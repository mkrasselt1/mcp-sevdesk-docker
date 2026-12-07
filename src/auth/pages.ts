import { SCOPES, type Scope } from "../permissions.js";

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#1d2330;--muted:#5d6675;--accent:#d9480f;--border:#dde1e7;--warn:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--fg:#e8eaee;--muted:#9aa3b2;--border:#2f3540;--warn:#f97066}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);display:flex;justify-content:center;padding:40px 16px}
main{background:var(--card);border:1px solid var(--border);border-radius:12px;max-width:460px;width:100%;padding:28px}
h1{font-size:20px;margin:0 0 4px}p.sub{color:var(--muted);margin:0 0 20px}
label.field{display:block;margin:12px 0 4px;font-weight:600}input[type=text],input[type=password]{width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;background:transparent;color:inherit;font:inherit}
.scope{display:flex;gap:10px;padding:10px 0;border-top:1px solid var(--border)}.scope small{display:block;color:var(--muted)}
.scope.danger strong{color:var(--warn)}
.client{background:var(--bg);border-radius:8px;padding:10px 12px;margin-bottom:16px;font-size:14px;word-break:break-all}
.actions{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:10px;border-radius:8px;border:1px solid var(--border);font:inherit;font-weight:600;cursor:pointer;background:transparent;color:inherit}
.hint{color:var(--muted);font-size:13px;margin:6px 0 0}.sep{text-align:center;color:var(--muted);margin:20px 0 4px;border-top:1px solid var(--border);padding-top:16px}
table{width:100%;border-collapse:collapse;font-size:14px;margin:8px 0 16px}td,th{text-align:left;padding:8px 4px;border-top:1px solid var(--border);vertical-align:top}
.inline{display:inline}.small{padding:4px 10px;font-size:13px;flex:none}.ok{color:#2b8a3e;margin:8px 0}
main.wide{max-width:720px}.scopes-inline label{display:inline-flex;gap:4px;margin-right:12px;font-size:14px}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}.err{color:var(--warn);margin:8px 0}
`;

export function layout(title: string, body: string): string {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export interface ClientView {
  name: string;
  redirectHost: string;
}

function clientBox(c: ClientView): string {
  return `<div class="client"><strong>${escapeHtml(c.name)}</strong><br>leitet weiter an<br><code>${escapeHtml(c.redirectHost)}</code></div>`;
}

export function loginPage(opts: {
  requestId: string;
  client: ClientView;
  error?: string;
  passwordLogin: boolean;
  keyLogin: boolean;
}): string {
  const rid = `<input type="hidden" name="request_id" value="${escapeHtml(opts.requestId)}">`;
  const buttons = `<div class="actions"><button type="submit" name="action" value="deny" formnovalidate>Abbrechen</button><button class="primary" type="submit" name="action" value="login">Weiter</button></div>`;
  const passwordForm = opts.passwordLogin ? `<form method="post" action="/consent/login">${rid}
<label class="field" for="u">Benutzername</label><input id="u" type="text" name="username" autocomplete="username" required${opts.keyLogin ? "" : " autofocus"}>
<label class="field" for="p">Passwort</label><input id="p" type="password" name="password" autocomplete="current-password" required>
${buttons}</form>` : "";
  const keyForm = opts.keyLogin ? `<form method="post" action="/consent/login">${rid}
<label class="field" for="k">Eigener sevdesk-API-Key</label><input id="k" type="password" name="sevdesk_key" autocomplete="off" required pattern="[0-9a-fA-F]{32}" autofocus>
<p class="hint">Zu finden in sevdesk unter Einstellungen → Benutzer → API-Token (nur für sevdesk-Administratoren).
Der Key wird geprüft und verschlüsselt gespeichert; der Zugriff gilt nur für dein eigenes sevdesk-Konto.</p>
${buttons}</form>` : "";
  const sep = opts.passwordLogin && opts.keyLogin ? `<p class="sep">oder</p>` : "";
  return layout(
    "Anmelden – sevdesk MCP",
    `<h1>sevdesk MCP</h1><p class="sub">Eine Anwendung möchte auf sevdesk zugreifen. Bitte melde dich an.</p>
${clientBox(opts.client)}
${opts.error ? `<p class="err">${escapeHtml(opts.error)}</p>` : ""}
${keyForm}${sep}${passwordForm}`
  );
}

export function consentPage(opts: {
  requestId: string;
  client: ClientView;
  username: string;
  available: Scope[];
  preselected: Scope[];
}): string {
  const items = opts.available
    .map((s) => {
      const danger = s !== "sevdesk:read" && s !== "sevdesk:write";
      return `<label class="scope${danger ? " danger" : ""}"><input type="checkbox" name="scope" value="${escapeHtml(s)}"${
        opts.preselected.includes(s) ? " checked" : ""
      }><span><strong>${escapeHtml(SCOPES[s].label)}${danger ? " ⚠" : ""}</strong><small>${escapeHtml(SCOPES[s].description)}</small></span></label>`;
    })
    .join("");
  return layout(
    "Zugriff freigeben – sevdesk MCP",
    `<h1>Zugriff freigeben</h1><p class="sub">Angemeldet als <strong>${escapeHtml(opts.username)}</strong>. Welche Rechte soll diese Anwendung bekommen?</p>
${clientBox(opts.client)}
<form method="post" action="/consent/approve">
<input type="hidden" name="request_id" value="${escapeHtml(opts.requestId)}">
${items}
<div class="actions"><button type="submit" name="action" value="deny">Ablehnen</button><button class="primary" type="submit" name="action" value="approve">Freigeben</button></div>
</form>`
  );
}

export function messagePage(title: string, message: string): string {
  return layout(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
}

export function adminLoginPage(error?: string, notice?: string): string {
  return layout(
    "Firmen-Admin – sevdesk MCP",
    `<h1>Firmen-Verwaltung</h1><p class="sub">Mit dem sevdesk-API-Key deiner Firma anmelden, um Unterbenutzer zu verwalten.</p>
${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}${notice ? `<p class="ok">${escapeHtml(notice)}</p>` : ""}
<form method="post" action="/admin/login">
<label class="field" for="k">sevdesk-API-Key</label><input id="k" type="password" name="sevdesk_key" autocomplete="off" required pattern="[0-9a-fA-F]{32}" autofocus>
<div class="actions"><button class="primary" type="submit">Anmelden</button></div>
</form>`
  );
}

export function adminDashboard(opts: {
  tenantLabel: string;
  tenantId: string;
  csrf: string;
  users: { name: string; scopes: Scope[] }[];
  error?: string;
  notice?: string;
}): string {
  const csrf = `<input type="hidden" name="csrf" value="${escapeHtml(opts.csrf)}">`;
  const scopeBoxes = (checked: Scope[]) =>
    `<span class="scopes-inline">${(Object.keys(SCOPES) as Scope[])
      .map((s) => `<label><input type="checkbox" name="scope" value="${escapeHtml(s)}"${checked.includes(s) ? " checked" : ""}>${escapeHtml(SCOPES[s].label)}</label>`)
      .join("")}</span>`;
  const rows = opts.users.length
    ? opts.users
        .map(
          (u) => `<tr><td><strong>${escapeHtml(u.name)}</strong></td><td>
<form method="post" action="/admin/users">${csrf}<input type="hidden" name="username" value="${escapeHtml(u.name)}">
${scopeBoxes(u.scopes)}<br><input type="password" name="password" placeholder="neues Passwort (optional)" autocomplete="new-password" style="margin:6px 0;max-width:260px">
<button class="small" type="submit">Speichern</button></form>
<form class="inline" method="post" action="/admin/users/delete">${csrf}<input type="hidden" name="username" value="${escapeHtml(u.name)}"><button class="small" type="submit">Löschen</button></form>
</td></tr>`
        )
        .join("")
    : `<tr><td colspan="2">Noch keine Unterbenutzer.</td></tr>`;
  return layout(
    "Firmen-Admin – sevdesk MCP",
    `<h1>Firmen-Verwaltung</h1><p class="sub">${escapeHtml(opts.tenantLabel)} · sevdesk-Firma ${escapeHtml(opts.tenantId)}</p>
${opts.error ? `<p class="err">${escapeHtml(opts.error)}</p>` : ""}${opts.notice ? `<p class="ok">${escapeHtml(opts.notice)}</p>` : ""}
<p>Unterbenutzer melden sich beim Verbinden mit Benutzername und Passwort an und arbeiten mit dem sevdesk-Key dieser Firma –
mit höchstens den hier angehakten Rechten.</p>
<table><tr><th>Benutzer</th><th>Rechte</th></tr>${rows}</table>
<h2 style="font-size:16px">Neuen Unterbenutzer anlegen</h2>
<form method="post" action="/admin/users">${csrf}
<label class="field" for="nu">Benutzername (klein, 3–50 Zeichen: a-z 0-9 . _ -)</label><input id="nu" type="text" name="username" required pattern="[a-z0-9][a-z0-9._\-]{2,49}">
<label class="field" for="np">Passwort (min. 12 Zeichen)</label><input id="np" type="password" name="password" required minlength="12" autocomplete="new-password">
<label class="field">Rechte</label>${scopeBoxes(["sevdesk:read"])}
<input type="hidden" name="create" value="1">
<div class="actions"><button class="primary" type="submit">Anlegen</button></div></form>
<h2 style="font-size:16px;margin-top:28px">sevdesk-Key ersetzen</h2>
<p class="hint">Z. B. nach einer Key-Erneuerung in sevdesk. Der neue Key muss zur selben Firma gehören.</p>
<form method="post" action="/admin/key">${csrf}<input type="password" name="sevdesk_key" required pattern="[0-9a-fA-F]{32}" autocomplete="off" placeholder="neuer sevdesk-API-Key">
<div class="actions"><button type="submit">Key ersetzen</button></div></form>
<h2 style="font-size:16px;margin-top:28px">Firma entfernen</h2>
<p class="hint">Löscht den gespeicherten Key, alle Unterbenutzer und beendet alle Verbindungen dieser Firma.</p>
<form method="post" action="/admin/tenant/delete">${csrf}<input type="text" name="confirm" placeholder="ENTFERNEN eingeben" required>
<div class="actions"><button type="submit">Firma entfernen</button></div></form>
<form method="post" action="/admin/logout" style="margin-top:24px">${csrf}<button type="submit">Abmelden</button></form>`
  ).replace("<main>", '<main class="wide">');
}
