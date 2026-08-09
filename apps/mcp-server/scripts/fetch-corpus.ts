import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { BIBLE_STRUCTURE, LSBibleClient, type TextSegment, type VerseContent } from "lsbible";

const DEFAULT_OUTPUT = resolve(import.meta.dir, "../data/lsbible.sql");
const CHECKPOINT_PATH = resolve(import.meta.dir, "../data/.corpus-checkpoint.json");
const SOURCE_URL = "https://read.lsbible.org";
const MAX_STATEMENT_BYTES = 90_000;
const MAX_ATTEMPTS = 6;
const REQUEST_DELAY_MS = Number.parseInt(process.env.LSBIBLE_REQUEST_DELAY_MS ?? "250", 10);

interface CorpusVerse {
  id: number;
  bookNumber: number;
  bookName: string;
  testament: string;
  sectionNumber: number;
  chapter: number;
  verse: number;
  plainText: string;
  segments: TextSegment[];
  hasSubheading: boolean;
  subheadingText: string | null;
  isPoetry: boolean;
  isProse: boolean;
  chapterStart: boolean;
}

interface Checkpoint {
  source: string;
  verses: CorpusVerse[];
}

const sleep = (milliseconds: number) =>
  new Promise<void>((resolvePromise) => setTimeout(resolvePromise, milliseconds));

function sectionNumber(bookNumber: number): number {
  if (bookNumber <= 5) return 1;
  if (bookNumber <= 17) return 2;
  if (bookNumber <= 22) return 3;
  if (bookNumber <= 27) return 4;
  if (bookNumber <= 39) return 5;
  if (bookNumber <= 44) return 6;
  if (bookNumber <= 57) return 7;
  return 8;
}

function referenceId(bookNumber: number, chapter: number, verse: number): number {
  return bookNumber * 1_000_000 + chapter * 1_000 + verse;
}

function serializeVerse(verse: VerseContent): CorpusVerse {
  const bookInfo = BIBLE_STRUCTURE[verse.reference.bookNumber];
  if (!bookInfo) {
    throw new Error(`Unknown book number ${verse.reference.bookNumber}`);
  }

  return {
    id: referenceId(verse.reference.bookNumber, verse.reference.chapter, verse.reference.verse),
    bookNumber: verse.reference.bookNumber,
    bookName: bookInfo.name,
    testament: bookInfo.testament,
    sectionNumber: sectionNumber(verse.reference.bookNumber),
    chapter: verse.reference.chapter,
    verse: verse.reference.verse,
    plainText: verse.plainText,
    segments: verse.segments,
    hasSubheading: verse.hasSubheading,
    subheadingText: verse.subheadingText,
    isPoetry: verse.isPoetry,
    isProse: verse.isProse,
    chapterStart: verse.chapterStart,
  };
}

async function loadCheckpoint(): Promise<Checkpoint> {
  const file = Bun.file(CHECKPOINT_PATH);
  if (!(await file.exists())) {
    return { source: SOURCE_URL, verses: [] };
  }
  const checkpoint = JSON.parse(await file.text()) as Checkpoint;
  if (checkpoint.source !== SOURCE_URL || !Array.isArray(checkpoint.verses)) {
    throw new Error(`Invalid corpus checkpoint at ${CHECKPOINT_PATH}`);
  }
  return checkpoint;
}

async function fetchRange(
  client: LSBibleClient,
  bookNumber: number,
  bookName: string,
  fromChapter: number,
  toChapter: number,
  verseCounts: number[]
): Promise<CorpusVerse[]> {
  const expectedVerseCount = verseCounts.reduce((sum, count) => sum + count, 0);
  const lastVerse = verseCounts.at(-1);
  if (!lastVerse) throw new Error(`Missing structure for ${bookName} ${toChapter}`);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const passage = await client.getPassage(
        bookName,
        fromChapter,
        1,
        bookName,
        toChapter,
        lastVerse
      );
      if (passage.verses.length !== expectedVerseCount) {
        throw new Error(
          `${bookName} ${fromChapter}-${toChapter}: expected ${expectedVerseCount} verses, received ${passage.verses.length}`
        );
      }

      let index = 0;
      for (let chapter = fromChapter; chapter <= toChapter; chapter++) {
        const chapterVerseCount = verseCounts[chapter - fromChapter];
        if (!chapterVerseCount) throw new Error(`Missing structure for ${bookName} ${chapter}`);
        for (let verse = 1; verse <= chapterVerseCount; verse++) {
          const actual = passage.verses[index]?.reference;
          if (
            actual?.bookNumber !== bookNumber ||
            actual.chapter !== chapter ||
            actual.verse !== verse
          ) {
            throw new Error(
              `${bookName} ${fromChapter}-${toChapter}: missing or out-of-order verse ${bookName} ${chapter}:${verse}`
            );
          }
          index += 1;
        }
      }
      return passage.verses.map(serializeVerse);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      const delay = 2 ** (attempt - 1) * 1_000 + Math.floor(Math.random() * 500);
      console.warn(
        `${bookName} ${fromChapter}-${toChapter} failed (attempt ${attempt}/${MAX_ATTEMPTS}); retrying in ${delay}ms:`,
        error
      );
      await sleep(delay);
    }
  }
  throw new Error(`Failed to fetch ${bookName} ${fromChapter}-${toChapter}`);
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlValue(value: string | number | boolean | null): string {
  if (value === null) return "NULL";
  if (typeof value === "string") return sqlString(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return String(value);
}

function sqlRow(verse: CorpusVerse): string {
  return `(${[
    verse.id,
    verse.bookNumber,
    verse.bookName,
    verse.testament,
    verse.sectionNumber,
    verse.chapter,
    verse.verse,
    verse.plainText,
    JSON.stringify(verse.segments),
    verse.hasSubheading,
    verse.subheadingText,
    verse.isPoetry,
    verse.isProse,
    verse.chapterStart,
  ]
    .map(sqlValue)
    .join(",")})`;
}

function buildInsertStatements(verses: CorpusVerse[]): string[] {
  const prefix = `INSERT INTO verses (
  id, book_number, book_name, testament, section_number, chapter, verse,
  plain_text, segments_json, has_subheading, subheading_text,
  is_poetry, is_prose, chapter_start
) VALUES\n`;
  const statements: string[] = [];
  let rows: string[] = [];

  for (const verse of verses) {
    const row = sqlRow(verse);
    const candidate = `${prefix}${[...rows, row].join(",\n")};`;
    if (rows.length > 0 && Buffer.byteLength(candidate) > MAX_STATEMENT_BYTES) {
      statements.push(`${prefix}${rows.join(",\n")};`);
      rows = [row];
    } else {
      rows.push(row);
    }
  }
  if (rows.length > 0) statements.push(`${prefix}${rows.join(",\n")};`);
  return statements;
}

function buildSql(verses: CorpusVerse[]): string {
  const contentHash = new Bun.CryptoHasher("sha256").update(JSON.stringify(verses)).digest("hex");
  const statements = buildInsertStatements(verses);

  return `-- Generated by scripts/fetch-corpus.ts using the LSBible TypeScript SDK.
-- LS Bible text is used with permission and is not relicensed under this repository's MIT license.
DELETE FROM verses;

${statements.join("\n\n")}

DELETE FROM corpus_metadata;
INSERT INTO corpus_metadata (key, value) VALUES
  ('source', ${sqlString(SOURCE_URL)}),
  ('content_sha256', ${sqlString(contentHash)}),
  ('verse_count', ${sqlString(String(verses.length))})
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
`;
}

async function main() {
  const outputPath = resolve(process.argv[2] ?? DEFAULT_OUTPUT);
  await mkdir(dirname(outputPath), { recursive: true });
  const checkpoint = await loadCheckpoint();
  const versesById = new Map(checkpoint.verses.map((verse) => [verse.id, verse]));
  const client = new LSBibleClient({ timeout: 60 });
  const books = Object.values(BIBLE_STRUCTURE).sort((a, b) => a.number - b.number);
  const chaptersPerRequest = 5;
  const totalRanges = books.reduce(
    (sum, book) => sum + Math.ceil(book.chapters / chaptersPerRequest),
    0
  );
  let processedRanges = 0;

  for (const book of books) {
    for (let fromChapter = 1; fromChapter <= book.chapters; fromChapter += chaptersPerRequest) {
      processedRanges += 1;
      const toChapter = Math.min(fromChapter + chaptersPerRequest - 1, book.chapters);
      const verseCounts = book.verses.slice(fromChapter - 1, toChapter);
      const isComplete = verseCounts.every((count, chapterOffset) =>
        Array.from({ length: count }, (_, verseOffset) =>
          referenceId(book.number, fromChapter + chapterOffset, verseOffset + 1)
        ).every((id) => versesById.has(id))
      );
      if (isComplete) {
        console.info(
          `[${processedRanges}/${totalRanges}] ${book.name} ${fromChapter}-${toChapter} (checkpoint)`
        );
        continue;
      }

      const rangeVerses = await fetchRange(
        client,
        book.number,
        book.name,
        fromChapter,
        toChapter,
        verseCounts
      );
      for (const verse of rangeVerses) versesById.set(verse.id, verse);
      await Bun.write(
        CHECKPOINT_PATH,
        `${JSON.stringify({ source: SOURCE_URL, verses: [...versesById.values()] })}\n`
      );
      console.info(`[${processedRanges}/${totalRanges}] ${book.name} ${fromChapter}-${toChapter}`);
      if (REQUEST_DELAY_MS > 0) await sleep(REQUEST_DELAY_MS);
    }
  }

  const verses = [...versesById.values()].sort((a, b) => a.id - b.id);
  const expectedTotal = books.reduce(
    (total, book) => total + book.verses.reduce((sum, count) => sum + count, 0),
    0
  );
  if (verses.length !== expectedTotal) {
    throw new Error(`Expected ${expectedTotal} verses, collected ${verses.length}`);
  }

  await Bun.write(outputPath, buildSql(verses));
  console.info(`Wrote ${verses.length} verses to ${outputPath}`);
}

await main();
