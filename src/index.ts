#!/usr/bin/env node
/**
 * stdio entry point (local use, e.g. Claude Desktop).
 * For the remote HTTP server with OAuth see http.ts.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSevdeskClient } from "./client.js";
import { createMcpServer, VERSION } from "./server.js";
import { ALL_SCOPES, parseScopes } from "./permissions.js";

const API_TOKEN = process.env.SEVDESK_API_TOKEN;

if (!API_TOKEN) {
  console.error("Error: SEVDESK_API_TOKEN environment variable is required");
  console.error("Please set it to your sevdesk API token");
  process.exit(1);
}

// Optional restriction for local use, e.g. SEVDESK_SCOPES="sevdesk:read".
// Unset = all scopes (previous behaviour).
const scopes = process.env.SEVDESK_SCOPES ? parseScopes(process.env.SEVDESK_SCOPES) : ALL_SCOPES;

const server = createMcpServer(createSevdeskClient(API_TOKEN), scopes);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`sevdesk MCP server ${VERSION} running on stdio (scopes: ${scopes.join(" ")})`);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
