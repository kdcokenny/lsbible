/**
 * LSBible SDK - Structured, type-safe Bible API client for TypeScript.
 *
 * @packageDocumentation
 */

// Client
export { LSBibleClient, type LSBibleClientOptions } from "./client.js";
export type { LSBibleReader } from "./reader.js";

// Cache providers and types
export { type CacheProvider, type CacheOptions, CacheTTL } from "./cache/interface.js";
export { MemoryCacheProvider } from "./cache/memory.js";
export { NoopCacheProvider } from "./cache/noop.js";

// Models and types
export {
  BookName,
  type VerseReference,
  type TextSegment,
  type VerseContent,
  type Passage,
  type SearchResponse,
  createPassage,
  createSearchResponse,
  createVerseContent,
  createVerseReference,
} from "./models.js";

// Books data
export {
  Testament,
  BibleSection,
  type BookInfo,
  BIBLE_STRUCTURE,
  BOOK_NAMES,
  BOOK_NUMBERS,
  SECTION_NAMES,
} from "./books.js";

// Reference helpers
export { getBookNumber, normalizeBookName, validateReference } from "./validators.js";

// Exceptions
export { LSBibleError, InvalidReferenceError, APIError, BuildIDError } from "./exceptions.js";
