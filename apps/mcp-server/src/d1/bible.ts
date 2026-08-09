import {
  APIError,
  BIBLE_STRUCTURE,
  type BookName,
  createPassage,
  createSearchResponse,
  createVerseContent,
  type LSBibleReader,
  type Passage,
  type SearchResponse,
  type TextSegment,
  validateReference,
} from "lsbible";

const SEARCH_RESULT_LIMIT = 100;

type BibleDatabase = Pick<D1DatabaseSession, "batch" | "prepare">;

interface VerseRow {
  id: number;
  book_number: number;
  book_name: string;
  chapter: number;
  verse: number;
  plain_text: string;
  segments_json: string;
  has_subheading: number;
  subheading_text: string | null;
  is_poetry: number;
  is_prose: number;
  chapter_start: number;
}

interface CountRow {
  count: number;
}

interface DistributionRow {
  key: number;
  count: number;
}

function rowToVerse(row: VerseRow) {
  return createVerseContent({
    reference: {
      bookNumber: row.book_number,
      chapter: row.chapter,
      verse: row.verse,
    },
    verseNumber: row.verse,
    segments: JSON.parse(row.segments_json) as TextSegment[],
    hasSubheading: row.has_subheading === 1,
    subheadingText: row.subheading_text,
    isPoetry: row.is_poetry === 1,
    isProse: row.is_prose === 1,
    chapterStart: row.chapter_start === 1,
  });
}

function rowsToPassage(rows: VerseRow[], title: string): Passage {
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) {
    throw new APIError(`No passage found for ${title}`);
  }

  return createPassage({
    fromRef: {
      bookNumber: first.book_number,
      chapter: first.chapter,
      verse: first.verse,
    },
    toRef: {
      bookNumber: last.book_number,
      chapter: last.chapter,
      verse: last.verse,
    },
    title,
    verses: rows.map(rowToVerse),
  });
}

function referenceId(bookNumber: number, chapter: number, verse: number): number {
  return bookNumber * 1_000_000 + chapter * 1_000 + verse;
}

function distribution(rows: DistributionRow[]): Record<string, number> {
  return Object.fromEntries(rows.map(({ key, count }) => [String(key), count]));
}

/**
 * Treat every user query as literal text instead of exposing FTS5 operators.
 * FTS still tokenizes punctuation and whitespace inside the quoted phrase.
 */
export function toFtsQuery(query: string): string {
  const normalized = query.normalize("NFKC").trim();
  if (!normalized) {
    throw new APIError("Search query must not be empty");
  }
  return `"${normalized.replaceAll('"', '""')}"`;
}

/** Read-only LS Bible repository backed entirely by a Cloudflare D1 database. */
export class D1BibleRepository implements LSBibleReader {
  constructor(private readonly database: BibleDatabase) {}

  async getVerse(book: BookName | string, chapter: number, verse: number): Promise<Passage> {
    const reference = validateReference(book, chapter, verse);
    const row = await this.database
      .prepare("SELECT * FROM verses WHERE id = ?")
      .bind(referenceId(reference.bookNumber, chapter, verse))
      .first<VerseRow>();

    if (!row) {
      throw new APIError(`No passage found for ${reference.toString()}`);
    }
    return rowsToPassage([row], reference.toString());
  }

  async getPassage(
    fromBook: BookName | string,
    fromChapter: number,
    fromVerse: number,
    toBook: BookName | string,
    toChapter: number,
    toVerse: number
  ): Promise<Passage> {
    const from = validateReference(fromBook, fromChapter, fromVerse);
    const to = validateReference(toBook, toChapter, toVerse);
    const fromId = referenceId(from.bookNumber, from.chapter, from.verse);
    const toId = referenceId(to.bookNumber, to.chapter, to.verse);
    if (fromId > toId) {
      throw new APIError(`Passage start ${from.toString()} must not come after ${to.toString()}`);
    }

    const { results } = await this.database
      .prepare("SELECT * FROM verses WHERE id BETWEEN ? AND ? ORDER BY id")
      .bind(fromId, toId)
      .all<VerseRow>();

    return rowsToPassage(results, `${from.toString()}-${to.toString()}`);
  }

  async getChapter(book: BookName | string, chapter: number): Promise<Passage> {
    const bookNumber = validateReference(book, chapter, 1).bookNumber;
    const bookInfo = BIBLE_STRUCTURE[bookNumber];
    if (!bookInfo) {
      throw new APIError(`Unknown book: ${book}`);
    }

    const { results } = await this.database
      .prepare("SELECT * FROM verses WHERE book_number = ? AND chapter = ? ORDER BY verse")
      .bind(bookNumber, chapter)
      .all<VerseRow>();

    return rowsToPassage(results, `${bookInfo.name} ${chapter}`);
  }

  async search(query: string): Promise<SearchResponse> {
    const startedAt = Date.now();
    const ftsQuery = toFtsQuery(query);
    const [matches, total, books, sections] = await this.database.batch([
      this.database
        .prepare(
          `SELECT v.*
             FROM verses_fts f
             JOIN verses v ON v.id = f.rowid
            WHERE verses_fts MATCH ?
            ORDER BY v.id
            LIMIT ?`
        )
        .bind(ftsQuery, SEARCH_RESULT_LIMIT),
      this.database
        .prepare("SELECT COUNT(*) AS count FROM verses_fts WHERE verses_fts MATCH ?")
        .bind(ftsQuery),
      this.database
        .prepare(
          `SELECT v.book_number AS key, COUNT(*) AS count
             FROM verses_fts f
             JOIN verses v ON v.id = f.rowid
            WHERE verses_fts MATCH ?
            GROUP BY v.book_number
            ORDER BY v.book_number`
        )
        .bind(ftsQuery),
      this.database
        .prepare(
          `SELECT v.section_number AS key, COUNT(*) AS count
             FROM verses_fts f
             JOIN verses v ON v.id = f.rowid
            WHERE verses_fts MATCH ?
            GROUP BY v.section_number
            ORDER BY v.section_number`
        )
        .bind(ftsQuery),
    ]);

    const verseRows = (matches?.results ?? []) as VerseRow[];
    const totalCount = ((total?.results[0] as CountRow | undefined)?.count ?? 0) as number;
    const passages = verseRows.map((row) =>
      rowsToPassage([row], `${row.book_name} ${row.chapter}:${row.verse}`)
    );

    return createSearchResponse({
      query,
      matchCount: totalCount,
      passages,
      durationMs: Date.now() - startedAt,
      timestamp: startedAt,
      totalCount,
      filteredCount: totalCount,
      countsByBook: distribution((books?.results ?? []) as DistributionRow[]),
      countsBySection: distribution((sections?.results ?? []) as DistributionRow[]),
    });
  }
}
