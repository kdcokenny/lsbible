/**
 * LSBible MCP Server - Cloudflare Workers Application
 *
 * Provides a stateless MCP SDK v2 Streamable HTTP endpoint. A fresh MCP
 * server is created for every request, so requests never share protocol state.
 */

import { createMcpHandler } from "agents/mcp/server";
import { createLSBibleMCPServer, LSBibleClient } from "lsbible/mcp";
import { CloudflareCacheProvider } from "./cache/cloudflare.js";

const mcpHandler = createMcpHandler(
  () => {
    const client = new LSBibleClient({
      cache: {
        provider: new CloudflareCacheProvider(),
      },
    });

    return createLSBibleMCPServer(client);
  },
  {
    route: "/mcp",
    allowedHostnames: ["lsbible.kdco.dev"],
    allowedOriginHostnames: ["lsbible.kdco.dev"],
  }
);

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

    return mcpHandler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
