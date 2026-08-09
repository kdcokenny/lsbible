CREATE TABLE corpus_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE verses (
  id INTEGER PRIMARY KEY,
  book_number INTEGER NOT NULL CHECK (book_number BETWEEN 1 AND 66),
  book_name TEXT NOT NULL,
  testament TEXT NOT NULL CHECK (testament IN ('OT', 'NT')),
  section_number INTEGER NOT NULL CHECK (section_number BETWEEN 1 AND 8),
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  verse INTEGER NOT NULL CHECK (verse > 0),
  plain_text TEXT NOT NULL,
  segments_json TEXT NOT NULL CHECK (json_valid(segments_json)),
  has_subheading INTEGER NOT NULL CHECK (has_subheading IN (0, 1)),
  subheading_text TEXT,
  is_poetry INTEGER NOT NULL CHECK (is_poetry IN (0, 1)),
  is_prose INTEGER NOT NULL CHECK (is_prose IN (0, 1)),
  chapter_start INTEGER NOT NULL CHECK (chapter_start IN (0, 1)),
  UNIQUE (book_number, chapter, verse)
);

CREATE VIRTUAL TABLE verses_fts USING fts5(
  plain_text,
  content = 'verses',
  content_rowid = 'id',
  tokenize = 'porter unicode61 remove_diacritics 2'
);

CREATE TRIGGER verses_fts_insert AFTER INSERT ON verses BEGIN
  INSERT INTO verses_fts(rowid, plain_text) VALUES (new.id, new.plain_text);
END;

CREATE TRIGGER verses_fts_delete AFTER DELETE ON verses BEGIN
  INSERT INTO verses_fts(verses_fts, rowid, plain_text)
  VALUES ('delete', old.id, old.plain_text);
END;

CREATE TRIGGER verses_fts_update AFTER UPDATE ON verses BEGIN
  INSERT INTO verses_fts(verses_fts, rowid, plain_text)
  VALUES ('delete', old.id, old.plain_text);
  INSERT INTO verses_fts(rowid, plain_text) VALUES (new.id, new.plain_text);
END;
