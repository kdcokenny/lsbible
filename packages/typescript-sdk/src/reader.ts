/**
 * Read-only contract implemented by LSBible data sources.
 *
 * The hosted API client is one implementation. MCP deployments can provide a
 * self-hosted implementation without coupling the protocol layer to an origin.
 */

import type { BookName, Passage, SearchResponse } from "./models.js";

export interface LSBibleReader {
  search(query: string): Promise<SearchResponse>;

  getVerse(book: BookName | string, chapter: number, verse: number): Promise<Passage>;

  getPassage(
    fromBook: BookName | string,
    fromChapter: number,
    fromVerse: number,
    toBook: BookName | string,
    toChapter: number,
    toVerse: number
  ): Promise<Passage>;

  getChapter(book: BookName | string, chapter: number): Promise<Passage>;
}
