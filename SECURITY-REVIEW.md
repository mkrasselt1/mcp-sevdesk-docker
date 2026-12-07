# Security-Review

Stand: 2026-12-07 · Basis: `nikolausm/mcp-sevdesk` @ `28f50eb` · Fork: `mkrasselt1/mcp-sevdesk-docker`

Vorgehen: manuelles Review plus drei unabhängige Audits (Original-Code, neuer OAuth-Teil, Tools/Container/Deployment),
Offline-Protokolltests und ein End-to-End-Test des OAuth-Flows gegen den gebauten Container. `npm audit`: 0 Schwachstellen.

## Original-Code (Upstream)

Keine kritischen Lücken. Das Projekt war nur für lokale Nutzung über stdio gedacht, mit einem einzigen API-Token, das alle Rechte hat.

| Schwere | Befund | Status im Fork |
|---|---|---|
| Hoch | `send_invoice_by_email` akzeptiert beliebige Empfänger, CC und BCC als freien Text. Ein durch Prompt Injection gesteuertes Modell kann so Rechnungen mit Kundendaten an Dritte schicken. | `z.email()`. Versand ist ohne `EMAIL_ALLOWED_RECIPIENTS` gesperrt. BCC und Zusatzanhänge sind standardmäßig aus. Eigener Scope `sevdesk:email`. |
| Hoch | Buchen, Stornieren, Löschen und Umsätze-Anlegen laufen ohne jede Einschränkung. Beträge sind beliebig, auch negativ. | Scopes mit Freigabeseite, MCP-Annotations (`destructiveHint`) und Wertebereiche für Beträge. |
| Mittel | `get_invoice_pdf` markiert die Rechnung als versendet (`preventSendBy` nicht gesetzt). | `preventSendBy=true` ist fest gesetzt. Der Parameter ist entfernt. |
| Mittel | `mark_invoice_as_sent` schickt `sendType`/`sendDraft` als Query statt als Body und setzt standardmäßig „E-Mail“. | Body laut Spezifikation, `sendType` ist Pflicht, Scope `sevdesk:booking`. |
| Mittel | `upload_voucher_file`: Größe unbegrenzt, `voucherId` wird ignoriert. | Maximal ca. 10 MB, Base64- und Dateinamen-Regex, Beschreibung korrigiert. *Offen:* Der Endpoint erwartet laut Spezifikation multipart/form-data. |
| Mittel | Kein Timeout für Anfragen an sevdesk. `limit` und `depth` sind unbegrenzt. | Timeout 30 s, `limit` maximal 1000, IDs als positive Ganzzahlen. |
| Niedrig | Ein Teil der Parameter wird ignoriert, etwa `limit`/`offset` bei `list_check_accounts`. Die Beschreibungen optionaler Felder gehen im JSON-Schema verloren. | Behoben. |
| Niedrig | Die vollständigen API-Fehlermeldungen gehen an das Modell zurück. | Auf 500 Zeichen gekürzt. |
| Niedrig | CI-Actions sind nur über Tags referenziert. | Auf Commit-SHAs gepinnt, Base-Image über Digest gepinnt. |

## Neuer Remote-/OAuth-Teil

Die Audits haben keine kritischen Lücken gefunden. Alle Funde der Stufen Hoch, Mittel und Niedrig sind behoben:

- **Redirect-URIs:** Bisher wurde nur der Hostname geprüft, also war jeder Pfad auf claude.ai erlaubt. Jetzt gilt eine exakte URI-Allowlist (`ALLOWED_REDIRECT_URIS`) plus Loopback. Die Freigabeseite zeigt Origin und Pfad.
- **Vorauswahl auf der Freigabeseite:** Bisher waren alle angefragten Scopes vorausgewählt. Jetzt sind Buchen, E-Mail und Löschen nie vorausgewählt.
- **Client-Registrierung:** Die Metadaten werden auf das Nötige reduziert. Bis zu 5 Redirect-URIs sind erlaubt. Ungenutzte Clients laufen nach 1 h ab, inaktive nach 30 Tagen. Ist der Speicher voll, wird der am längsten ungenutzte Client verdrängt.
- **Brute Force:** Sperre pro Benutzer (5 Fehlversuche, dann 15 Minuten), globale Obergrenze von 30 Fehlversuchen pro Minute und Rate-Limits pro IP.
- **Passwortänderung:** Bestehende Tokens werden dadurch ungültig (Fingerprint auf Basis des Passwort-Hashes).
- **`__proto__`-Lookups:** Abgefangen über `hasOwnProperty`.
- **Offene Anfragen:** Höchstens 20 pro IP, gespeicherte Scopes werden bereinigt.
- **Gemeinsamer sevdesk-Token:** Auf Wunsch gilt `SEVDESK_API_TOKEN` standardmäßig für alle Benutzer (Opt-out mit `"use_shared_token": false`). Wer in `users.json` eingetragen wird, arbeitet also mit dem Firmenkonto, eingeschränkt durch seine Scopes.
- **Client-Secrets:** Laufen nicht mehr ab. Der Standard des SDK, 30 Tage, hätte den Refresh-Flow gebrochen.

Geprüft und solide:

- **PKCE und Codes:** PKCE S256. Codes haben 256 Bit, werden gehasht gespeichert, gelten 60 s und nur einmal.
- **Redirect und Login:** Exakter `redirect_uri`-Abgleich. Die Request-ID wird beim Login rotiert. Login-Timing ist konstant (Dummy-Hash).
- **Refresh-Tokens:** Werden rotiert. Wird ein Token wiederverwendet, sperrt das die ganze Familie.
- **Audience:** RFC-8707-Audience wird geprüft.
- **Freigabeseite:** CSP ohne Skripte, `frame-ancestors 'none'` und HTML-Escaping.
- **Token-Speicher:** Tokens nur als SHA-256 gespeichert, Datei mit Modus 0600 und atomar geschrieben.
- **Rechteentzug:** Entzieht man einem Benutzer Rechte, wirkt das sofort.
- **Container:** Läuft als Nicht-root, mit `read_only`, `cap_drop ALL` und ohne Secrets im Image.

## Mandanten-Modus (Bring your own token, ab 1.2.0)

Ein weiteres Audit des Mandanten-Codes hat einen **hohen** Fund ergeben, der behoben ist:

- **Übernahme innerhalb einer Firma:** Jeder Key derselben sevdesk-Firma konnte die Verwaltung der Firma übernehmen. Außerdem hat jeder Key-Login den gespeicherten Firmen-Key still ausgetauscht, sodass Unterbenutzer danach mit dem Key einer anderen Person gearbeitet hätten.
  → Eine Firma ist jetzt an den Key gebunden, mit dem sie angelegt wurde. Nur dieser Key kann sie verwalten oder den Key ausdrücklich ersetzen. Ein anderer Key derselben Firma kann sie nur übernehmen, wenn der hinterlegte Key bei sevdesk nicht mehr gültig ist. OAuth-Logins ändern nie etwas an der Firma.

Ebenfalls behoben:

- **Sperre umgehbar:** Mit anderer Groß-/Kleinschreibung des Benutzernamens ließ sich die Sperre nach Fehlversuchen umgehen.
- **Globale Sperre als DoS:** Viele Fehlversuche konnten alle Logins auf dem Server sperren. Jetzt werden Logins nur noch gebremst.
- **Keine Ressourcengrenzen:** Jetzt gibt es eine Höchstzahl an Firmen und an Unterbenutzern pro Firma, ein Rate-Limit für die Admin-Seite und Passwort-Hashing ohne Blockieren des Servers.
- **Benutzernamen erkennbar:** Fremde Benutzernamen ließen sich über die Fehlermeldung herausfinden. Die Meldung ist jetzt neutral.
- **Allowlist und Löschen:**
  - Bestehende Tokens werden bei jeder Nutzung erneut gegen `ALLOWED_SEVDESK_CLIENT_IDS` geprüft.
  - „Firma entfernen“ löscht den gespeicherten Key, alle Unterbenutzer und alle Tokens.
- **Admin-Seite:** POST-Anfragen werden nur vom eigenen Origin angenommen, auch beim Login. Eine Sitzung endet, sobald der Firmen-Key wechselt.
- **Zuordnung von Personen:** Die Identität eines Key-Inhabers wird nicht mehr aus `/SevUser` einer womöglich anderen Person übernommen. Es gibt keine Key-Fragmente mehr in Anzeigen oder Speicher.
- **Verschlüsselungsschlüssel:** Fehlt `ENCRYPTION_KEY`, gibt der Server eine deutliche Warnung aus.

Geprüft und solide:

- Firmen sind voneinander isoliert. Jede Aktion ist auf die Firma der Sitzung beschränkt.
- Ein Token kann nie mit dem Key einer anderen Firma ausgeführt werden.
- Im Firmen-Modus ist der Mandanten-Modus nicht erreichbar.
- Keys sind mit AES-256-GCM verschlüsselt und haben das Format 32 Hex-Zeichen, was Raten ausschließt.

Restrisiko: Ohne `ALLOWED_SEVDESK_CLIENT_IDS` kann **jede** sevdesk-Firma den Server nutzen, auch ein Testkonto. Für den produktiven Betrieb wird empfohlen, die Variable zu setzen.

## Restrisiken / Betriebshinweise

- **Prompt Injection bleibt grundsätzlich möglich.** Daten aus sevdesk, zum Beispiel Kontaktbeschreibungen, können das Modell beeinflussen. Gefährliche Scopes deshalb nur bei Bedarf freigeben und `EMAIL_ALLOWED_RECIPIENTS` eng setzen.
- **Port nicht öffentlich machen.** Port 3000 nur an `127.0.0.1` binden und ausschließlich über den Plesk-Proxy mit TLS ausliefern. Ein offener Port würde HTTP ohne TLS bereitstellen und gefälschte `X-Forwarded-For`-Header erlauben.
- **Rechte für `/data` setzen.** Bei einem Bind-Mount muss das Host-Verzeichnis uid 1000 gehören (`chown 1000:1000`).
- **Speicher-Hinweis.** Der Token-Speicher ist eine JSON-Datei und für wenige Benutzer gedacht. Bei vielen Benutzern auf SQLite umstellen.
