/**
 * LSBible MCP Server Module
 *
 * Provides Model Context Protocol access to the Legacy Standard Bible.
 *
 * @example
 * ```ts
 * // Create and start server with stdio transport
 * import { createLSBibleMCPServer } from 'lsbible/mcp';
 * import { serveStdio } from '@modelcontextprotocol/server/stdio';
 *
 * serveStdio(() => createLSBibleMCPServer());
 * ```
 *
 * @example
 * ```ts
 * // Create and start server with HTTP transport
 * import { createLSBibleMCPServer } from 'lsbible/mcp';
 * import { createMcpHandler } from '@modelcontextprotocol/server';
 *
 * const handler = createMcpHandler(() => createLSBibleMCPServer());
 * const response = handler.fetch(request);
 * ```
 */

// Export main factory function
export { createLSBibleMCPServer } from "./server.js";

// Export registration functions (for advanced use)
export { registerTools } from "./tools.js";
export { registerResources } from "./resources.js";
export { registerPrompts } from "./prompts.js";

// Re-export client and cache for MCP server use
export { LSBibleClient } from "../client.js";
export type { LSBibleReader } from "../reader.js";
export { type CacheProvider, type CacheOptions, CacheTTL } from "../cache/interface.js";
export { MemoryCacheProvider } from "../cache/memory.js";
export { NoopCacheProvider } from "../cache/noop.js";

// Export types
export type * from "./types.js";
