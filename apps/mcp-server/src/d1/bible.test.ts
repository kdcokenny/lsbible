import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { D1BibleRepository, toFtsQuery } from "./bible.js";

class TestStatement {
  private values: SQLQueryBindings[] = [];

  constructor(
    private readonly database: Database,
    private readonly sql: string
  ) {}

  bind(...values: unknown[]) {
    this.values = values as SQLQueryBindings[];
    return this;
  }

  async first<T>() {
    return (this.database.query(this.sql).get(...this.values) as T | null) ?? null;
  }

  async all<T>() {
    return {
      success: true as const,
      meta: {},
      results: this.database.query(this.sql).all(...this.values) as T[],
    };
  }
}

function d1Adapter(database: Database): D1DatabaseSession {
  return {
    prepare: (sql: string) => new TestStatement(database, sql),
    batch: (statements: Array<TestStatement>) =>
      Promise.all(statements.map((statement) => statement.all())),
  } as unknown as D1DatabaseSession;
}

function insertVerse(
  database: Database,
  bookNumber: number,
  bookName: string,
  sectionNumber: number,
  chapter: number,
  verse: number,
  text: string
) {
  const id = bookNumber * 1_000_000 + chapter * 1_000 + verse;
  const segments = JSON.stringify([
    {
      text,
      isRedLetter: false,
      isItalic: false,
      isBold: false,
      isSmallCaps: false,
    },
  ]);
  database
    .query(
      `INSERT INTO verses (
        id, book_number, book_name, testament, section_number, chapter, verse,
        plain_text, segments_json, has_subheading, subheading_text,
        is_poetry, is_prose, chapter_start
      ) VALUES (?, ?, ?, 'NT', ?, ?, ?, ?, ?, 0, NULL, 0, 1, ?)`
    )
    .run(
      id,
      bookNumber,
      bookName,
      sectionNumber,
      chapter,
      verse,
      text,
      segments,
      verse === 1 ? 1 : 0
    );
}

describe("D1BibleRepository", () => {
  let sqlite: Database;
  let repository: D1BibleRepository;

  beforeEach(async () => {
    sqlite = new Database(":memory:");
    const migration = await readFile(
      resolve(import.meta.dir, "../../migrations/0001_create_bible_corpus.sql"),
      "utf8"
    );
    sqlite.exec(migration);
    insertVerse(sqlite, 43, "John", 6, 3, 16, "For God so loved the world");
    insertVerse(sqlite, 43, "John", 6, 3, 17, "For God did not send the Son to judge the world");
    insertVerse(sqlite, 45, "Romans", 7, 5, 8, "God demonstrates His own love toward us");
    repository = new D1BibleRepository(d1Adapter(sqlite));
  });

  afterEach(() => sqlite.close());

  test("looks up a verse without an origin fetch", async () => {
    const passage = await repository.getVerse("John", 3, 16);

    expect(passage.verses).toHaveLength(1);
    expect(passage.verses[0]?.plainText).toBe("For God so loved the world");
  });

  test("returns canonical ranges and chapters", async () => {
    const [passage, chapter] = await Promise.all([
      repository.getPassage("John", 3, 16, "John", 3, 17),
      repository.getChapter("John", 3),
    ]);

    expect(passage.verses.map((verse) => verse.reference.verse)).toEqual([16, 17]);
    expect(chapter.verses).toHaveLength(2);
  });

  test("searches literal phrases and returns distributions", async () => {
    const results = await repository.search("love toward");

    expect(results.matchCount).toBe(1);
    expect(results.passages[0]?.fromRef.toString()).toBe("Romans 5:8");
    expect(results.countsByBook).toEqual({ "45": 1 });
    expect(results.countsBySection).toEqual({ "7": 1 });
  });

  test("quotes FTS operators and rejects empty queries", async () => {
    expect(toFtsQuery('love OR "faith"')).toBe('"love OR ""faith"""');
    expect((await repository.search('love OR "faith"')).matchCount).toBe(0);
    expect(() => toFtsQuery("  ")).toThrow("must not be empty");
  });
});
