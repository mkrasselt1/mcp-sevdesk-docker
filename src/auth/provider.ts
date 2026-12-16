import { randomBytes, randomUUID } from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { ALL_SCOPES, isScope, parseScopes, type Scope } from "../permissions.js";
import { JsonStore, sha256, type TokenRecord } from "./store.js";
import { userFingerprint, type UserDirectory } from "./users.js";
import { identifySevdeskKey, keyFingerprint, type KeyVault } from "./byot.js";
import { subUserFingerprint, subUserPrincipal, type TenantStore } from "./tenants.js";
import { consentPage, loginPage, messagePage, type ClientView } from "./pages.js";

export interface ProviderOptions {
  store: JsonStore;
  users: UserDirectory;
  /** Canonical resource URL of the MCP endpoint (e.g. https://mcp.example.de/mcp). */
  resourceUrl: URL;
  /**
   * Exact redirect URIs dynamically registered clients may use (query/fragment not allowed).
   * Loopback redirects (http://localhost|127.0.0.1|[::1]:<any port>/<any path>) are allowed if allowLoopbackRedirects.
   */
  allowedRedirectUris: string[];
  allowLoopbackRedirects: boolean;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  maxClients: number;
  /** Self-registration with the user's own sevdesk API key ("bring your own token"). */
  byot?: {
    vault: KeyVault;
    tenants: TenantStore;
    sevdeskBaseUrl: string;
    /** If non-empty, only these sevdesk company (SevClient) ids may sign in. */
    allowedClientIds: string[];
  };
}

/** Who is logged in: a local user or a sevdesk key holder. */
interface Principal {
  username: string;
  label: string;
  scopes: Scope[];
  fingerprint: string;
  /** Encrypted sevdesk API key (BYOT only). */
  sevdeskKeyEnc?: string;
}

interface PendingAuthorization {
  clientId: string;
  params: AuthorizationParams;
  expiresAt: number;
  principal?: Principal;
  failedLogins: number;
  ip: string;
}

interface AuthCode {
  clientId: string;
  username: string;
  scopes: Scope[];
  codeChallenge: string;
  redirectUri: string;
  expiresAt: number;
  fingerprint: string;
  sevdeskKeyEnc?: string;
}

const PENDING_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const MAX_PENDING = 1000;
const MAX_PENDING_PER_IP = 20;
/** Per-username lockout: after N failures within the window, lock for the window. */
const USER_MAX_FAILURES = 5;
const USER_LOCK_WINDOW_MS = 15 * 60 * 1000;
/** Above this many failed password logins per minute, all password logins are delayed (no hard lockout). */
const GLOBAL_MAX_FAILURES_PER_MIN = 30;
/** Clients that never obtained a token are removed after this time. */
const UNUSED_CLIENT_TTL_MS = 60 * 60 * 1000;
/** Clients without token activity for this long are removed. */
const IDLE_CLIENT_TTL_MS = 30 * 24 * 3600 * 1000;
/** Scopes that are never pre-ticked on the consent screen. */
const SENSITIVE_SCOPES: Scope[] = ["sevdesk:booking", "sevdesk:email", "sevdesk:delete", "sevdesk:enshrine"];

const has = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

const token = () => randomBytes(32).toString("base64url");

export class SevdeskOAuthProvider implements OAuthServerProvider {
  private pending = new Map<string, PendingAuthorization>();
  private codes = new Map<string, AuthCode>(); // key = sha256(code)
  private userFailures = new Map<string, { count: number; first: number }>();
  private globalFailures: number[] = [];

  constructor(private readonly opts: ProviderOptions) {
    setInterval(() => this.sweep(), 60_000).unref();
  }

  // ---------------------------------------------------------------- clients

  get clientsStore(): OAuthRegisteredClientsStore {
    const { store, maxClients } = this.opts;
    return {
      getClient: (clientId) => (has(store.data.clients, clientId) ? store.data.clients[clientId] : undefined),
      registerClient: (client) => {
        const uris = (client.redirect_uris ?? []).map(String);
        if (uris.length === 0 || uris.length > 5) {
          throw new InvalidClientMetadataError("Between 1 and 5 redirect_uris are required");
        }
        for (const uri of uris) {
          if (uri.length > 512 || !this.redirectUriAllowed(uri)) {
            throw new InvalidClientMetadataError(`redirect_uri ${uri.slice(0, 100)} is not allowed on this server`);
          }
        }
        if (Object.keys(store.data.clients).length >= maxClients) this.evictClients(true);
        if (Object.keys(store.data.clients).length >= maxClients) {
          throw new InvalidClientMetadataError("Client registration limit reached");
        }
        // Keep only the metadata we need; drop jwks, contacts, logos etc. to bound store size.
        const full: OAuthClientInformationFull = {
          client_id: randomUUID(),
          client_id_issued_at: Math.floor(Date.now() / 1000),
          redirect_uris: uris,
          client_name: typeof client.client_name === "string" ? client.client_name.slice(0, 100) : undefined,
          token_endpoint_auth_method: client.token_endpoint_auth_method === "none" ? "none" : "client_secret_post",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          client_secret: client.client_secret,
          client_secret_expires_at: client.client_secret ? 0 : undefined,
        };
        if (client.token_endpoint_auth_method === "client_secret_basic") full.token_endpoint_auth_method = "client_secret_basic";
        store.data.clients[full.client_id] = full;
        store.clientMeta[full.client_id] = { createdAt: Date.now() };
        store.save();
        return full;
      },
    };
  }

  private redirectUriAllowed(uri: string): boolean {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      return false;
    }
    if (url.username || url.password || url.hash) return false;
    if (this.opts.allowLoopbackRedirects && url.protocol === "http:" && LOOPBACK.includes(url.hostname)) return true;
    if (url.protocol !== "https:" || url.search) return false;
    return this.opts.allowedRedirectUris.includes("*") || this.opts.allowedRedirectUris.includes(url.href);
  }

  /** Removes abandoned clients. With force, also evicts the least recently used client when still full. */
  private evictClients(force = false): void {
    const { store } = this.opts;
    const now = Date.now();
    const active = new Set<string>();
    for (const map of [store.data.accessTokens, store.data.refreshTokens]) {
      for (const rec of Object.values(map)) active.add(rec.clientId);
    }
    let changed = false;
    for (const id of Object.keys(store.data.clients)) {
      const meta = store.clientMeta[id] ?? { createdAt: 0 };
      const lastUsed = meta.lastUsedAt ?? 0;
      const neverUsed = !lastUsed && !active.has(id) && now - meta.createdAt > UNUSED_CLIENT_TTL_MS;
      const idle = !active.has(id) && lastUsed && now - lastUsed > IDLE_CLIENT_TTL_MS;
      if (neverUsed || idle) {
        delete store.data.clients[id];
        delete store.clientMeta[id];
        changed = true;
      }
    }
    if (force && Object.keys(store.data.clients).length >= this.opts.maxClients) {
      const victim = Object.keys(store.data.clients)
        .filter((id) => !active.has(id))
        .sort((a, b) => (store.clientMeta[a]?.lastUsedAt ?? store.clientMeta[a]?.createdAt ?? 0) -
          (store.clientMeta[b]?.lastUsedAt ?? store.clientMeta[b]?.createdAt ?? 0))[0];
      if (victim) {
        delete store.data.clients[victim];
        delete store.clientMeta[victim];
        changed = true;
      }
    }
    if (changed) store.save();
  }

  // ---------------------------------------------------------- authorization

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (params.resource && !this.resourceMatches(params.resource)) {
      throw new InvalidTargetError("Unknown resource");
    }
    const ip = res.req.ip ?? "unknown";
    if (this.pending.size >= MAX_PENDING) this.sweep();
    let perIp = 0;
    for (const p of this.pending.values()) if (p.ip === ip) perIp++;
    if (this.pending.size >= MAX_PENDING || perIp >= MAX_PENDING_PER_IP) {
      this.sendMessage(res, 503, messagePage("Zu viele Anfragen", "Bitte später erneut versuchen."));
      return;
    }
    const requestId = token();
    this.pending.set(requestId, {
      clientId: client.client_id,
      params: { ...params, scopes: (params.scopes ?? []).filter(isScope).slice(0, ALL_SCOPES.length) },
      expiresAt: Date.now() + PENDING_TTL_MS,
      failedLogins: 0,
      ip,
    });
    this.sendPage(res, client, params, this.loginView(requestId, client, params));
  }

  private loginView(requestId: string, client: OAuthClientInformationFull, params: AuthorizationParams, error?: string): string {
    return loginPage({
      requestId,
      client: this.clientView(client, params),
      error,
      passwordLogin: this.opts.users.size > 0 || !!this.opts.byot,
      keyLogin: !!this.opts.byot,
    });
  }

  /** Router for the login + consent form posts. */
  consentRouter(): Router {
    const router = express.Router();
    router.use(
      "/consent",
      rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false }),
      express.urlencoded({ extended: false, limit: "10kb" })
    );

    router.post("/consent/login", async (req, res) => {
      const ctx = await this.loadPending(req, res);
      if (!ctx) return;
      const { requestId, pending, client } = ctx;

      if (req.body.action !== "login") return this.deny(res, requestId, pending);

      const sevdeskKey = String(req.body.sevdesk_key ?? "").trim().slice(0, 200);
      const byKey = !!this.opts.byot && sevdeskKey.length > 0;
      const username = String(req.body.username ?? "").trim().slice(0, 100);
      // Lockout key: the (case-folded) username, or (for key logins) the client IP.
      const lockKey = byKey ? `byot@${req.ip}` : username.toLowerCase();
      // Distributed password guessing: slow everything down instead of locking everyone out.
      if (!byKey && this.globalThrottled()) await new Promise((r) => setTimeout(r, 2000));
      const lockMsg = this.loginLocked(lockKey);
      if (lockMsg) {
        this.sendPage(res, client, pending.params, this.loginView(requestId, client, pending.params, lockMsg), 429);
        return;
      }

      let principal: Principal | undefined;
      let errorMsg = "Benutzername oder Passwort falsch.";
      if (byKey) {
        errorMsg = "Der sevdesk-API-Key ist ungültig.";
        try {
          const identity = await identifySevdeskKey(sevdeskKey, this.opts.byot!.sevdeskBaseUrl);
          const allowed = this.opts.byot!.allowedClientIds;
          if (identity && allowed.length && !(identity.clientId && allowed.includes(identity.clientId))) {
            errorMsg = "Diese sevdesk-Firma ist für diesen Server nicht freigeschaltet.";
          } else if (identity) {
            // Note: an OAuth key login never creates or changes a tenant (that only happens at /admin).
            principal = {
              username: identity.principal,
              label: identity.label,
              scopes: [...ALL_SCOPES],
              fingerprint: keyFingerprint(sevdeskKey),
              sevdeskKeyEnc: this.opts.byot!.vault.encrypt(sevdeskKey),
            };
          }
        } catch (e) {
          console.error("[byot] sevdesk check failed:", e instanceof Error ? e.message : e);
          this.sendPage(res, client, pending.params,
            this.loginView(requestId, client, pending.params, "sevdesk ist gerade nicht erreichbar. Bitte später erneut versuchen."), 502);
          return;
        }
      } else {
        const password = String(req.body.password ?? "").slice(0, 1000);
        const tenants = this.opts.byot?.tenants;
        if (this.opts.users.get(username) || !tenants) {
          const user = await this.opts.users.authenticate(username, password);
          if (user) {
            principal = { username: user.username, label: user.username, scopes: user.scopes, fingerprint: userFingerprint(user) };
          }
        } else {
          const found = await tenants.authenticate(username.toLowerCase(), password);
          if (found) {
            const name = username.toLowerCase();
            principal = {
              username: subUserPrincipal(found.tenant.id, name),
              label: `${name} (${found.tenant.label})`,
              scopes: found.user.scopes,
              fingerprint: subUserFingerprint(found.tenant.id, name, found.user),
            };
          }
        }
      }

      if (!principal) {
        this.recordFailure(lockKey, !byKey);
        console.error(`[auth] failed ${byKey ? "key" : "password"} login${byKey ? "" : ` for "${username.replace(/[^\w.@-]/g, "?")}"`} from ${req.ip}`);
        pending.failedLogins++;
        if (pending.failedLogins >= MAX_FAILED_LOGINS) {
          this.pending.delete(requestId);
          this.sendMessage(res, 403, messagePage("Gesperrt", "Zu viele Fehlversuche. Bitte die Verbindung neu starten."));
          return;
        }
        this.sendPage(res, client, pending.params, this.loginView(requestId, client, pending.params, errorMsg), 401);
        return;
      }

      this.userFailures.delete(lockKey);
      // Rotate the request id on login so a pre-login id cannot be reused for consent.
      this.pending.delete(requestId);
      const newId = token();
      pending.principal = principal;
      pending.expiresAt = Date.now() + PENDING_TTL_MS;
      this.pending.set(newId, pending);

      const requested = (pending.params.scopes ?? []).filter(isScope);
      // Sensitive scopes are never pre-ticked, even if requested: the user must opt in explicitly.
      const preselected = (requested.length ? requested : (["sevdesk:read"] as Scope[])).filter(
        (s) => principal!.scopes.includes(s) && !SENSITIVE_SCOPES.includes(s)
      );
      this.sendPage(res, client, pending.params, consentPage({
        requestId: newId,
        client: this.clientView(client, pending.params),
        username: principal.label,
        available: ALL_SCOPES.filter((s) => principal!.scopes.includes(s)),
        preselected,
      }));
    });

    router.post("/consent/approve", async (req, res) => {
      const ctx = await this.loadPending(req, res);
      if (!ctx) return;
      const { requestId, pending } = ctx;
      this.pending.delete(requestId); // single use

      const user = pending.principal;
      if (!user) {
        this.sendMessage(res, 400, messagePage("Ungültige Anfrage", "Bitte zuerst anmelden."));
        return;
      }
      if (req.body.action !== "approve") return this.deny(res, requestId, pending);

      const selected = ([] as string[]).concat(req.body.scope ?? []);
      const scopes = parseScopes(selected.join(" ")).filter((s) => user.scopes.includes(s));
      if (scopes.length === 0) {
        return this.redirect(res, pending.params, { error: "invalid_scope", error_description: "No scopes granted" });
      }

      const code = token();
      this.codes.set(sha256(code), {
        clientId: pending.clientId,
        username: user.username,
        scopes,
        codeChallenge: pending.params.codeChallenge,
        redirectUri: pending.params.redirectUri,
        expiresAt: Date.now() + CODE_TTL_MS,
        fingerprint: user.fingerprint,
        sevdeskKeyEnc: user.sevdeskKeyEnc,
      });
      console.error(`[auth] ${user.username} granted ${scopes.join(" ")} to client ${pending.clientId}`);
      this.redirect(res, pending.params, { code });
    });

    return router;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const code = this.codes.get(sha256(authorizationCode));
    if (!code || code.clientId !== client.client_id || code.expiresAt < Date.now()) {
      throw new InvalidGrantError("Invalid authorization code");
    }
    return code.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL
  ): Promise<OAuthTokens> {
    const key = sha256(authorizationCode);
    const code = this.codes.get(key);
    this.codes.delete(key); // single use, even on failure
    if (!code || code.clientId !== client.client_id || code.expiresAt < Date.now()) {
      throw new InvalidGrantError("Invalid authorization code");
    }
    if (redirectUri !== undefined && redirectUri !== code.redirectUri) {
      throw new InvalidGrantError("redirect_uri mismatch");
    }
    if (resource && !this.resourceMatches(resource)) throw new InvalidTargetError("Unknown resource");
    if (!this.resolve(code.username, code.fingerprint, code.sevdeskKeyEnc)) throw new InvalidGrantError("User credentials changed");
    return this.issueTokens(client.client_id, code.username, code.scopes, randomUUID(), code.fingerprint, code.sevdeskKeyEnc);
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL
  ): Promise<OAuthTokens> {
    const { store } = this.opts;
    const key = sha256(refreshToken);
    const record = has(store.data.refreshTokens, key) ? store.data.refreshTokens[key] : undefined;
    if (!record || record.clientId !== client.client_id || record.expiresAt < Date.now()) {
      throw new InvalidGrantError("Invalid refresh token");
    }
    if (record.used) {
      // Refresh token reuse => likely theft. Revoke the whole grant family.
      this.revokeFamily(record.family);
      throw new InvalidGrantError("Refresh token already used");
    }
    if (resource && !this.resourceMatches(resource)) throw new InvalidTargetError("Unknown resource");

    const user = this.resolve(record.username, record.fingerprint, record.sevdeskKeyEnc);
    if (!user) {
      this.revokeFamily(record.family);
      throw new InvalidGrantError("User no longer exists or credentials changed");
    }
    let granted = record.scopes.filter((s) => user.scopes.includes(s));
    if (scopes?.length) {
      const requested = parseScopes(scopes.join(" "));
      if (requested.length === 0) throw new InvalidScopeError("No valid scopes requested");
      if (requested.some((s) => !granted.includes(s))) throw new InvalidGrantError("Scope exceeds original grant");
      granted = requested;
    }
    record.used = true;
    return this.issueTokens(client.client_id, record.username, granted, record.family ?? randomUUID(), record.fingerprint!, record.sevdeskKeyEnc);
  }

  async verifyAccessToken(accessToken: string): Promise<AuthInfo> {
    const key = sha256(accessToken);
    const tokens = this.opts.store.data.accessTokens;
    const record = has(tokens, key) ? tokens[key] : undefined;
    if (!record || record.expiresAt < Date.now()) throw new InvalidTokenError("Invalid or expired token");
    // Password change, user re-creation or disabling BYOT invalidates existing tokens.
    const user = this.resolve(record.username, record.fingerprint, record.sevdeskKeyEnc);
    if (!user) throw new InvalidTokenError("User no longer exists or credentials changed");
    return {
      token: accessToken,
      clientId: record.clientId,
      // Permissions removed from the user afterwards take effect immediately.
      scopes: record.scopes.filter((s) => user.scopes.includes(s)),
      expiresAt: Math.floor(record.expiresAt / 1000),
      resource: new URL(record.resource),
      extra: { username: record.username, ...(user.sevdeskKey ? { sevdeskToken: user.sevdeskKey } : {}) },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const { store } = this.opts;
    const key = sha256(request.token);
    for (const map of [store.data.accessTokens, store.data.refreshTokens] as Record<string, TokenRecord>[]) {
      const rec = has(map, key) ? map[key] : undefined;
      if (rec && rec.clientId === client.client_id) {
        if (rec.family) this.revokeFamily(rec.family);
        delete map[key];
      }
    }
    store.save();
  }

  // ---------------------------------------------------------------- helpers

  /** Re-validates the principal behind a code/token. Returns its current max scopes (and decrypted sevdesk key for BYOT). */
  private resolve(username: string, fingerprint: string | undefined, sevdeskKeyEnc?: string):
    { scopes: Scope[]; sevdeskKey?: string } | undefined {
    if (sevdeskKeyEnc) {
      if (!this.opts.byot) return undefined;
      // Re-check the company allowlist on every use, so removing a company takes effect immediately.
      const allowed = this.opts.byot.allowedClientIds;
      const company = /^sevdesk:([^:]+):key:/.exec(username)?.[1];
      if (allowed.length && !(company && allowed.includes(company))) return undefined;
      const apiKey = this.opts.byot.vault.decrypt(sevdeskKeyEnc);
      if (!apiKey || keyFingerprint(apiKey) !== fingerprint) return undefined;
      return { scopes: [...ALL_SCOPES], sevdeskKey: apiKey };
    }
    if (username.startsWith("t:")) {
      // Sub-user of a tenant: tenant key is looked up at use time, so key rotation/tenant deletion apply at once.
      const tenants = this.opts.byot?.tenants;
      const m = /^t:(.+):([^:]+)$/.exec(username);
      if (!tenants || !m) return undefined;
      const allowed = this.opts.byot!.allowedClientIds;
      if (allowed.length && !allowed.includes(m[1])) return undefined;
      const tenant = tenants.get(m[1]);
      const sub = tenant && Object.prototype.hasOwnProperty.call(tenant.users, m[2]) ? tenant.users[m[2]] : undefined;
      if (!tenant || !sub || subUserFingerprint(tenant.id, m[2], sub) !== fingerprint) return undefined;
      const apiKey = tenants.apiKey(tenant);
      if (!apiKey) return undefined;
      return { scopes: sub.scopes, sevdeskKey: apiKey };
    }
    const user = this.opts.users.get(username);
    if (!user || userFingerprint(user) !== fingerprint) return undefined;
    return { scopes: user.scopes };
  }

  private issueTokens(clientId: string, username: string, scopes: Scope[], family: string, fingerprint: string,
    sevdeskKeyEnc?: string): OAuthTokens {
    const { store, accessTokenTtlSec, refreshTokenTtlSec, resourceUrl } = this.opts;
    const access = token();
    const refresh = token();
    const base = { clientId, username, scopes, resource: resourceUrl.href, family, fingerprint, ...(sevdeskKeyEnc ? { sevdeskKeyEnc } : {}) };
    store.clientMeta[clientId] = { ...(store.clientMeta[clientId] ?? { createdAt: Date.now() }), lastUsedAt: Date.now() };
    store.data.accessTokens[sha256(access)] = { ...base, expiresAt: Date.now() + accessTokenTtlSec * 1000 };
    store.data.refreshTokens[sha256(refresh)] = { ...base, expiresAt: Date.now() + refreshTokenTtlSec * 1000 };
    store.save();
    return {
      access_token: access,
      token_type: "bearer",
      expires_in: accessTokenTtlSec,
      refresh_token: refresh,
      scope: scopes.join(" "),
    };
  }

  private revokeFamily(family: string | undefined): void {
    if (!family) return;
    const { store } = this.opts;
    for (const map of [store.data.accessTokens, store.data.refreshTokens] as Record<string, TokenRecord>[]) {
      for (const [k, v] of Object.entries(map)) if (v.family === family) delete map[k];
    }
    store.save();
  }

  /** Shared brute-force protection for the tenant admin page. */
  checkLock(key: string): string | undefined {
    return this.loginLocked(key);
  }
  noteFailure(key: string): void {
    this.recordFailure(key, false);
  }
  clearFailures(key: string): void {
    this.userFailures.delete(key);
  }

  /** Revokes all OAuth tokens of the given principal (e.g. deleted sub-user). */
  revokePrincipal(username: string): void {
    this.revokeWhere((u) => u === username);
  }

  /** Revokes all tokens of a company: its sub-users and its key holders. */
  revokeTenant(tenantId: string): void {
    this.revokeWhere((u) => u.startsWith(`t:${tenantId}:`) || u.startsWith(`sevdesk:${tenantId}:key:`));
  }

  private revokeWhere(match: (username: string) => boolean): void {
    const { store } = this.opts;
    for (const map of [store.data.accessTokens, store.data.refreshTokens] as Record<string, TokenRecord>[]) {
      for (const [k, v] of Object.entries(map)) if (match(v.username)) delete map[k];
    }
    store.save();
  }

  private loginLocked(username: string): string | undefined {
    const now = Date.now();
    const f = this.userFailures.get(username);
    if (f && now - f.first < USER_LOCK_WINDOW_MS && f.count >= USER_MAX_FAILURES) {
      return "Dieses Konto ist vorübergehend gesperrt. Bitte in 15 Minuten erneut versuchen.";
    }
    return undefined;
  }

  private globalThrottled(): boolean {
    const now = Date.now();
    this.globalFailures = this.globalFailures.filter((t) => now - t < 60_000);
    return this.globalFailures.length >= GLOBAL_MAX_FAILURES_PER_MIN;
  }

  private recordFailure(username: string, countGlobal: boolean): void {
    const now = Date.now();
    if (countGlobal) this.globalFailures.push(now);
    if (this.globalFailures.length > 10_000) this.globalFailures = this.globalFailures.slice(-1000);
    const f = this.userFailures.get(username);
    if (!f || now - f.first >= USER_LOCK_WINDOW_MS) this.userFailures.set(username, { count: 1, first: now });
    else f.count++;
    if (this.userFailures.size > 10_000) this.userFailures.clear();
  }

  private resourceMatches(resource: URL): boolean {
    const norm = (u: URL) => u.href.replace(/#.*$/, "").replace(/\/$/, "");
    return norm(resource) === norm(this.opts.resourceUrl);
  }

  private async loadPending(req: Request, res: Response) {
    const requestId = String(req.body?.request_id ?? "");
    const pending = this.pending.get(requestId);
    if (!pending || pending.expiresAt < Date.now()) {
      this.pending.delete(requestId);
      this.sendMessage(res, 400, messagePage("Anfrage abgelaufen", "Bitte die Verbindung in deinem MCP-Client neu starten."));
      return undefined;
    }
    const clients = this.opts.store.data.clients;
    const client = has(clients, pending.clientId) ? clients[pending.clientId] : undefined;
    if (!client) {
      this.pending.delete(requestId);
      this.sendMessage(res, 400, messagePage("Unbekannter Client", "Der Client ist nicht mehr registriert."));
      return undefined;
    }
    return { requestId, pending, client };
  }

  private deny(res: Response, requestId: string, pending: PendingAuthorization): void {
    this.pending.delete(requestId);
    this.redirect(res, pending.params, { error: "access_denied", error_description: "User denied the request" });
  }

  private redirect(res: Response, params: AuthorizationParams, values: Record<string, string>): void {
    const url = new URL(params.redirectUri);
    for (const [k, v] of Object.entries(values)) url.searchParams.set(k, v);
    if (params.state) url.searchParams.set("state", params.state);
    res.redirect(302, url.href);
  }

  private clientView(client: OAuthClientInformationFull, params: AuthorizationParams): ClientView {
    const u = new URL(params.redirectUri);
    return { name: client.client_name || "Unbenannter Client", redirectHost: u.origin + u.pathname };
  }

  /** Sends an HTML page with strict headers. form-action must allow the redirect target (browsers apply it to redirects). */
  private sendPage(res: Response, _client: OAuthClientInformationFull, params: AuthorizationParams, html: string, status = 200): void {
    const redirectOrigin = new URL(params.redirectUri).origin;
    res
      .status(status)
      .set({
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${redirectOrigin}; frame-ancestors 'none'; base-uri 'none'`,
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
      })
      .type("html")
      .send(html);
  }

  private sendMessage(res: Response, status: number, html: string): void {
    res.status(status).set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    }).type("html").send(html);
  }

  private sweep(): void {
    const now = Date.now();
    for (const [k, v] of this.pending) if (v.expiresAt < now) this.pending.delete(k);
    for (const [k, v] of this.codes) if (v.expiresAt < now) this.codes.delete(k);
    for (const [k, v] of this.userFailures) if (now - v.first >= USER_LOCK_WINDOW_MS) this.userFailures.delete(k);
    this.opts.store.prune();
    this.evictClients();
  }
}
