#!/usr/bin/env node
/**
 * Remote MCP server (Streamable HTTP) with built-in OAuth 2.1 authorization server,
 * login and per-scope consent screen. Intended to run behind a TLS reverse proxy (e.g. Plesk/nginx).
 */
import express from "express";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { createSevdeskClient, SEVDESK_BASE_URL, type SevdeskClient } from "./client.js";
import { createMcpServer, VERSION } from "./server.js";
import { ALL_SCOPES, type Scope } from "./permissions.js";
import { JsonStore } from "./auth/store.js";
import { UserDirectory } from "./auth/users.js";
import { SevdeskOAuthProvider } from "./auth/provider.js";
import { KeyVault } from "./auth/byot.js";
import { TenantStore } from "./auth/tenants.js";
import { adminRouter } from "./admin.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Error: ${name} environment variable is required`);
    process.exit(1);
  }
  return value;
}

const list = (v: string | undefined, fallback: string[]) =>
  v ? v.split(",").map((s) => s.trim()).filter(Boolean) : fallback;

const PUBLIC_URL = new URL(required("PUBLIC_URL").replace(/\/+$/, "") + "/");
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || "/data";
const MCP_URL = new URL("mcp", PUBLIC_URL);

if (PUBLIC_URL.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(PUBLIC_URL.hostname)) {
  console.error("Error: PUBLIC_URL must use https");
  process.exit(1);
}

const users = new UserDirectory(process.env.USERS_FILE || join(DATA_DIR, "users.json"));
const DEFAULT_SEVDESK_TOKEN = process.env.SEVDESK_API_TOKEN;

/**
 * Mode selection:
 *  - SEVDESK_API_TOKEN set   → company mode: only configured users (ADMIN_* / users.json), no self-registration.
 *  - SEVDESK_API_TOKEN unset → "bring your own token": anyone with a valid sevdesk API key can sign in and
 *                              only reaches their own sevdesk account (optionally limited by ALLOWED_SEVDESK_CLIENT_IDS).
 */
const BYOT = !DEFAULT_SEVDESK_TOKEN && process.env.SELF_REGISTRATION !== "false";
const allowedSevdeskClients = list(process.env.ALLOWED_SEVDESK_CLIENT_IDS, []);

if (!BYOT && users.size === 0) {
  console.error("Error: no users configured. Set ADMIN_USERNAME + ADMIN_PASSWORD(_HASH) or provide USERS_FILE.");
  process.exit(1);
}
if (BYOT) {
  console.error(
    `[byot] self-registration with own sevdesk API key enabled` +
      (allowedSevdeskClients.length ? ` (companies: ${allowedSevdeskClients.join(", ")})` : " for ANY sevdesk account – consider ALLOWED_SEVDESK_CLIENT_IDS")
  );
}

const vault = BYOT ? new KeyVault(process.env.ENCRYPTION_KEY, join(DATA_DIR, "encryption.key")) : undefined;
const tenants = vault
  ? new TenantStore(join(DATA_DIR, "tenants.json"), vault, {
      maxTenants: Number(process.env.MAX_TENANTS) || 100,
      maxUsersPerTenant: Number(process.env.MAX_USERS_PER_TENANT) || 50,
    })
  : undefined;
if (BYOT && !process.env.ENCRYPTION_KEY) {
  console.error("[byot] WARNING: ENCRYPTION_KEY not set – the encryption key is stored on the same volume as the encrypted sevdesk keys.");
}

const provider = new SevdeskOAuthProvider({
  store: new JsonStore(join(DATA_DIR, "oauth-store.json")),
  users,
  resourceUrl: MCP_URL,
  allowedRedirectUris: list(process.env.ALLOWED_REDIRECT_URIS, [
    "https://claude.ai/api/mcp/auth_callback",
    "https://claude.com/api/mcp/auth_callback",
  ]),
  allowLoopbackRedirects: process.env.ALLOW_LOOPBACK_REDIRECTS !== "false",
  accessTokenTtlSec: Number(process.env.ACCESS_TOKEN_TTL) || 3600,
  refreshTokenTtlSec: Number(process.env.REFRESH_TOKEN_TTL) || 30 * 24 * 3600,
  maxClients: Number(process.env.MAX_CLIENTS) || 200,
  byot: BYOT
    ? {
        vault: vault!,
        tenants: tenants!,
        sevdeskBaseUrl: SEVDESK_BASE_URL,
        allowedClientIds: allowedSevdeskClients,
      }
    : undefined,
});

const app = express();
app.disable("x-powered-by");
// Number of reverse proxies in front (Plesk nginx = 1). Needed for correct client IPs in rate limiting.
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 1));

// Health check before host validation so Docker's HEALTHCHECK on localhost works.
app.get("/healthz", (_req, res) => res.json({ ok: true }));

// DNS-rebinding protection.
app.use(hostHeaderValidation(list(process.env.ALLOWED_HOSTS, [PUBLIC_URL.hostname, "localhost", "127.0.0.1"])));

app.use((_req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Strict-Transport-Security": "max-age=31536000" });
  next();
});

app.use(
  mcpAuthRouter({
    provider,
    issuerUrl: PUBLIC_URL,
    resourceServerUrl: MCP_URL,
    scopesSupported: ALL_SCOPES,
    resourceName: "sevdesk MCP",
    // Secrets of confidential clients do not expire (the SDK default of 30 days would break refresh).
    clientRegistrationOptions: { clientSecretExpirySeconds: 0 },
  })
);
app.use(provider.consentRouter());
if (tenants) {
  app.use(adminRouter({
    tenants,
    users,
    provider,
    sevdeskBaseUrl: SEVDESK_BASE_URL,
    allowedClientIds: allowedSevdeskClients,
    publicUrl: PUBLIC_URL,
  }));
}

const bearer = requireBearerAuth({
  verifier: provider,
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(MCP_URL),
  expectedResource: MCP_URL,
});

const clientCache = new Map<string, SevdeskClient>();
function sevdeskClientFor(username: string): SevdeskClient | undefined {
  const user = username ? users.get(username) : undefined;
  if (!user) return undefined;
  // Default: the sevdesk API key from SEVDESK_API_TOKEN. Optional per-user override via "sevdesk_token",
  // or opt out with "use_shared_token": false.
  const apiToken = user.sevdeskToken ?? (user.useSharedToken ? DEFAULT_SEVDESK_TOKEN : undefined);
  if (!apiToken) return undefined;
  let client = clientCache.get(apiToken);
  if (!client) clientCache.set(apiToken, (client = createSevdeskClient(apiToken)));
  return client;
}

app.post("/mcp", bearer, express.json({ limit: process.env.MAX_BODY_SIZE || "15mb" }), async (req, res) => {
  const username = String(req.auth?.extra?.username ?? "");
  const ownKey = req.auth?.extra?.sevdeskToken;
  // BYOT tokens carry the user's own (decrypted) sevdesk key; never fall back to anything else for them.
  const client = typeof ownKey === "string" ? createSevdeskClient(ownKey) : sevdeskClientFor(username);
  if (!client) {
    res.status(403).json({ jsonrpc: "2.0", error: { code: -32001, message: "No sevdesk API token configured for this user" }, id: null });
    return;
  }
  // Stateless: a fresh server per request, limited to the scopes of this token.
  const server = createMcpServer(client, (req.auth?.scopes ?? []) as Scope[]);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("[mcp] request failed:", error instanceof Error ? error.message : error);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  }
});

app.all("/mcp", (_req, res) => {
  res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

// Reload users.json on SIGHUP (e.g. `docker kill -s HUP <container>`).
process.on("SIGHUP", () => {
  try {
    users.reload();
    console.error(`[auth] reloaded ${users.size} user(s)`);
  } catch (e) {
    console.error("[auth] reload failed:", e instanceof Error ? e.message : e);
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.error(`sevdesk MCP ${VERSION} (HTTP+OAuth) listening on :${PORT}, endpoint ${MCP_URL.href}`);
});
