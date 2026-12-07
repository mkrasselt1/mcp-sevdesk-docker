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
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}.err{color:var(--warn);margin:8px 0}
`;

function layout(title: string, body: string): string {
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

export function loginPage(opts: { requestId: string; client: ClientView; error?: string }): string {
  return layout(
    "Anmelden – sevdesk MCP",
    `<h1>sevdesk MCP</h1><p class="sub">Eine Anwendung möchte auf sevdesk zugreifen. Bitte melde dich an.</p>
${clientBox(opts.client)}
${opts.error ? `<p class="err">${escapeHtml(opts.error)}</p>` : ""}
<form method="post" action="/consent/login">
<input type="hidden" name="request_id" value="${escapeHtml(opts.requestId)}">
<label class="field" for="u">Benutzername</label><input id="u" type="text" name="username" autocomplete="username" required autofocus>
<label class="field" for="p">Passwort</label><input id="p" type="password" name="password" autocomplete="current-password" required>
<div class="actions"><button type="submit" name="action" value="deny">Abbrechen</button><button class="primary" type="submit" name="action" value="login">Weiter</button></div>
</form>`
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
