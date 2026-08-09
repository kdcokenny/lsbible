/**
 * LSBible MCP Server - Cloudflare Workers Application
 *
 * Provides a stateless MCP SDK v2 Streamable HTTP endpoint. A fresh MCP
 * server is created for every request, so requests never share protocol state.
 */

import { createMcpHandler } from "agents/mcp/server";
import { createLSBibleMCPServer } from "lsbible/mcp";
import { MCP_ROUTE, TRUSTED_HOSTNAMES } from "./config.js";
import { D1BibleRepository } from "./d1/bible.js";

function createHandler(env: Env) {
  // The unconstrained session allows D1 read replicas to serve this immutable
  // corpus while keeping every query in one MCP request sequentially consistent.
  const database = env.BIBLE_DB.withSession("first-unconstrained");
  return createMcpHandler(() => createLSBibleMCPServer(new D1BibleRepository(database)), {
    route: MCP_ROUTE,
    allowedHostnames: TRUSTED_HOSTNAMES,
    allowedOriginHostnames: TRUSTED_HOSTNAMES,
  });
}

/**
 * Cloudflare Workers fetch handler
 *
 * Routes requests to the appropriate endpoint:
 * - /mcp: Stateless MCP v2 Streamable HTTP transport
 * - /: Health check endpoint
 */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("LSBible MCP Server - OK", {
        headers: { "Content-Type": "text/plain" },
      });
    }

    return createHandler(env)(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
