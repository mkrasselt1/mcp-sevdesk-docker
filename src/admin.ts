/**
 * Tenant admin pages (BYOT mode only): a sevdesk company admin signs in with their sevdesk API key
 * and manages sub-users of *their* company. No cross-tenant access is possible: every action is scoped
 * to the tenant id stored in the server-side session.
 */
import express, { type Request, type Response, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { identifySevdeskKey, keyFingerprint } from "./auth/byot.js";
import { USERNAME_RE, subUserPrincipal, type TenantStore } from "./auth/tenants.js";
import type { UserDirectory } from "./auth/users.js";
import type { SevdeskOAuthProvider } from "./auth/provider.js";
import { adminDashboard, adminLoginPage } from "./auth/pages.js";

interface Session {
  tenantId: string;
  /** Fingerprint of the owner key used to log in; session dies when the tenant key changes. */
  keyFingerprint: string;
  csrf: string;
  expiresAt: number;
}

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 500;

export function adminRouter(opts: {
  tenants: TenantStore;
  users: UserDirectory;
  provider: SevdeskOAuthProvider;
  sevdeskBaseUrl: string;
  allowedClientIds: string[];
  publicUrl: URL;
}): Router {
  const { tenants, users, provider } = opts;
  const sessions = new Map<string, Session>();
  const secure = opts.publicUrl.protocol === "https:";
  const cookieName = secure ? "__Host-mcp_admin" : "mcp_admin";
  const router = express.Router();

  const headers = (res: Response) =>
    res.set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    });

  const getSession = (req: Request): [string, Session] | undefined => {
    const cookie = req.headers.cookie ?? "";
    const m = cookie.split(/;\s*/).find((c) => c.startsWith(cookieName + "="));
    const id = m?.slice(cookieName.length + 1);
    const s = id ? sessions.get(id) : undefined;
    const t = s ? tenants.get(s.tenantId) : undefined;
    if (!id || !s || s.expiresAt < Date.now() || !t || t.keyFingerprint !== s.keyFingerprint) {
      if (id) sessions.delete(id);
      return undefined;
    }
    s.expiresAt = Date.now() + SESSION_TTL_MS; // sliding expiry
    return [id, s];
  };

  const setCookie = (res: Response, value: string, maxAge: number) =>
    res.append(
      "Set-Cookie",
      `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`
    );

  /** All admin POSTs must come from our own origin (browsers always send Origin on form POSTs). */
  const sameOrigin = (req: Request) => req.headers.origin === opts.publicUrl.origin;

  /** CSRF: same-origin check + per-session token. */
  const checkPost = (req: Request, s: Session): boolean => {
    if (!sameOrigin(req)) return false;
    const a = Buffer.from(String(req.body?.csrf ?? ""));
    const b = Buffer.from(s.csrf);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const render = (res: Response, s: Session, extra: { error?: string; notice?: string } = {}, status = 200) => {
    const t = tenants.get(s.tenantId)!;
    const list = Object.entries(t.users)
      .map(([name, u]) => ({ name, scopes: u.scopes }))
      .sort((a, b) => a.name.localeCompare(b.name));
    headers(res).status(status).type("html").send(
      adminDashboard({ tenantLabel: t.label, tenantId: t.id, csrf: s.csrf, users: list, ...extra })
    );
  };

  router.use("/admin", express.urlencoded({ extended: false, limit: "10kb" }));
  // Limits scrypt/file-write load from a single client.
  const postLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });
  router.post("/admin/*splat", postLimit);

  router.get("/admin", (req, res) => {
    const sess = getSession(req);
    if (!sess) return void headers(res).type("html").send(adminLoginPage());
    render(res, sess[1]);
  });

  router.post(
    "/admin/login",
    rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false }),
    async (req, res) => {
      if (!sameOrigin(req)) return void headers(res).status(403).type("html").send(adminLoginPage("Ungültige Anfrage."));
      const lockKey = `admin@${req.ip}`;
      const lock = provider.checkLock(lockKey);
      if (lock) return void headers(res).status(429).type("html").send(adminLoginPage(lock));
      const apiKey = String(req.body.sevdesk_key ?? "").trim().slice(0, 200);
      let identity;
      try {
        identity = await identifySevdeskKey(apiKey, opts.sevdeskBaseUrl);
      } catch {
        return void headers(res).status(502).type("html").send(adminLoginPage("sevdesk ist gerade nicht erreichbar."));
      }
      if (!identity) {
        provider.noteFailure(lockKey);
        return void headers(res).status(401).type("html").send(adminLoginPage("Der sevdesk-API-Key ist ungültig."));
      }
      if (opts.allowedClientIds.length && !(identity.clientId && opts.allowedClientIds.includes(identity.clientId))) {
        return void headers(res).status(403).type("html").send(adminLoginPage("Diese sevdesk-Firma ist für diesen Server nicht freigeschaltet."));
      }
      provider.clearFailures(lockKey);
      if (!identity.clientId) {
        return void headers(res).status(400).type("html").send(adminLoginPage("Die sevdesk-Firma zu diesem Key konnte nicht ermittelt werden."));
      }
      const tenantId = identity.clientId;
      const fp = keyFingerprint(apiKey);
      const existing = tenants.get(tenantId);
      let notice: string | undefined;
      try {
        if (!existing) {
          tenants.setOwner(tenantId, identity.label, apiKey, fp);
          console.error(`[admin] company ${tenantId}: created by key ${fp.slice(0, 8)} from ${req.ip}`);
        } else if (existing.keyFingerprint !== fp) {
          // Another key of the same company: only allowed to take over if the stored owner key is dead.
          const storedKey = tenants.apiKey(existing);
          let storedValid = false;
          if (storedKey) {
            try {
              storedValid = !!(await identifySevdeskKey(storedKey, opts.sevdeskBaseUrl));
            } catch {
              return void headers(res).status(502).type("html").send(adminLoginPage("sevdesk ist gerade nicht erreichbar."));
            }
          }
          if (storedValid) {
            console.error(`[admin] company ${tenantId}: rejected admin login with non-owner key ${fp.slice(0, 8)} from ${req.ip}`);
            return void headers(res).status(403).type("html").send(adminLoginPage(
              "Diese Firma wird bereits mit einem anderen sevdesk-Key verwaltet. Der bisherige Admin kann den Key hier ersetzen oder die Firma entfernen."));
          }
          tenants.setOwner(tenantId, identity.label, apiKey, fp);
          notice = "Der bisher hinterlegte Key war ungültig – die Verwaltung wurde auf deinen Key übertragen. Bitte die Unterbenutzer prüfen.";
          console.error(`[admin] company ${tenantId}: taken over by key ${fp.slice(0, 8)} (old owner key invalid) from ${req.ip}`);
        }
      } catch (e) {
        return void headers(res).status(503).type("html").send(adminLoginPage(e instanceof Error ? e.message : "Fehler"));
      }
      const now = Date.now();
      for (const [k, v] of sessions) if (v.expiresAt < now) sessions.delete(k);
      if (sessions.size >= MAX_SESSIONS) {
        return void headers(res).status(503).type("html").send(adminLoginPage("Zu viele aktive Sitzungen. Bitte später erneut versuchen."));
      }
      const id = randomBytes(32).toString("base64url");
      const session = { tenantId, keyFingerprint: fp, csrf: randomBytes(24).toString("base64url"), expiresAt: now + SESSION_TTL_MS };
      sessions.set(id, session);
      setCookie(res, id, SESSION_TTL_MS / 1000);
      if (notice) return render(res, session, { notice });
      res.redirect(303, "/admin");
    }
  );

  router.post("/admin/key", async (req, res) => {
    const sess = getSession(req);
    if (!sess) return void res.redirect(303, "/admin");
    const s = sess[1];
    if (!checkPost(req, s)) return render(res, s, { error: "Ungültige Anfrage (CSRF)." }, 403);
    const apiKey = String(req.body.sevdesk_key ?? "").trim().slice(0, 200);
    let identity;
    try {
      identity = await identifySevdeskKey(apiKey, opts.sevdeskBaseUrl);
    } catch {
      return render(res, s, { error: "sevdesk ist gerade nicht erreichbar." }, 502);
    }
    if (!identity || identity.clientId !== s.tenantId) {
      return render(res, s, { error: "Der neue Key ist ungültig oder gehört nicht zu dieser Firma." }, 400);
    }
    const fp = keyFingerprint(apiKey);
    tenants.setOwner(s.tenantId, identity.label, apiKey, fp);
    s.keyFingerprint = fp;
    console.error(`[admin] company ${s.tenantId}: owner key replaced by ${fp.slice(0, 8)}`);
    render(res, s, { notice: "Key ersetzt. Unterbenutzer arbeiten ab sofort mit dem neuen Key." });
  });

  router.post("/admin/tenant/delete", (req, res) => {
    const sess = getSession(req);
    if (!sess) return void res.redirect(303, "/admin");
    const s = sess[1];
    if (!checkPost(req, s)) return render(res, s, { error: "Ungültige Anfrage (CSRF)." }, 403);
    if (req.body.confirm !== "ENTFERNEN") return render(res, s, { error: "Zum Bestätigen ENTFERNEN eingeben." }, 400);
    tenants.deleteTenant(s.tenantId);
    provider.revokeTenant(s.tenantId);
    for (const [k, v] of sessions) if (v.tenantId === s.tenantId) sessions.delete(k);
    console.error(`[admin] company ${s.tenantId}: removed (key, sub-users and tokens deleted)`);
    setCookie(res, "", 0);
    headers(res).type("html").send(adminLoginPage(undefined, "Firma entfernt: gespeicherter Key, Unterbenutzer und alle Verbindungen wurden gelöscht."));
  });

  router.post("/admin/logout", (req, res) => {
    const sess = getSession(req);
    if (sess && checkPost(req, sess[1])) sessions.delete(sess[0]);
    setCookie(res, "", 0);
    res.redirect(303, "/admin");
  });

  router.post("/admin/users", async (req, res) => {
    const sess = getSession(req);
    if (!sess) return void res.redirect(303, "/admin");
    const s = sess[1];
    if (!checkPost(req, s)) return render(res, s, { error: "Ungültige Anfrage (CSRF)." }, 403);

    const username = String(req.body.username ?? "").trim().toLowerCase();
    const password = String(req.body.password ?? "");
    const scopes = ([] as string[]).concat(req.body.scope ?? []).map(String);
    const creating = req.body.create === "1";
    const tenant = tenants.get(s.tenantId)!;
    const exists = Object.prototype.hasOwnProperty.call(tenant.users, username);

    if (!USERNAME_RE.test(username)) return render(res, s, { error: "Ungültiger Benutzername." }, 400);
    if (password && password.length < 12) return render(res, s, { error: "Passwort muss mindestens 12 Zeichen haben." }, 400);
    if (creating) {
      // Usernames are global: they must not collide with other tenants or server users.
      if (exists || tenants.findUser(username) || users.get(username)) {
        return render(res, s, { error: "Dieser Benutzername ist nicht verfügbar." }, 409);
      }
    } else if (!exists) {
      return render(res, s, { error: "Unbekannter Benutzer." }, 404);
    }
    try {
      await tenants.setUser(s.tenantId, username, { password: password || undefined, scopes });
    } catch (e) {
      return render(res, s, { error: e instanceof Error ? e.message : "Fehler" }, 400);
    }
    console.error(`[admin] company ${s.tenantId}: ${creating ? "created" : "updated"} sub-user ${username}`);
    render(res, s, { notice: creating ? `${username} angelegt.` : `${username} gespeichert.` });
  });

  router.post("/admin/users/delete", (req, res) => {
    const sess = getSession(req);
    if (!sess) return void res.redirect(303, "/admin");
    const s = sess[1];
    if (!checkPost(req, s)) return render(res, s, { error: "Ungültige Anfrage (CSRF)." }, 403);
    const username = String(req.body.username ?? "").trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(tenants.get(s.tenantId)!.users, username)) {
      return render(res, s, { error: "Unbekannter Benutzer." }, 404);
    }
    tenants.deleteUser(s.tenantId, username);
    provider.revokePrincipal(subUserPrincipal(s.tenantId, username));
    console.error(`[admin] company ${s.tenantId}: deleted sub-user ${username}`);
    render(res, s, { notice: `${username} gelöscht.` });
  });

  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of sessions) if (v.expiresAt < now) sessions.delete(k);
  }, 60_000).unref();

  return router;
}
