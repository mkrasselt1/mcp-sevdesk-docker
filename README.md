# mcp-sevdesk

Ein MCP (Model Context Protocol) Server für die sevdesk API. Ermöglicht die Integration von sevdesk-Buchhaltungsfunktionen in Claude und andere MCP-kompatible Anwendungen.

## Features

- **Kontakte**: Erstellen, lesen, aktualisieren und löschen von Kontakten (Kunden, Lieferanten, Partner)
- **Rechnungen**: Auflisten, abrufen, als PDF exportieren, per E-Mail versenden, buchen und stornieren
- **Belege (Voucher)**: Verwalten von Eingangsrechnungen und Ausgaben
- **Bankkonten**: Verwalten von Bankkonten und Transaktionen
- **Artikel**: Verwalten von Produkten und Dienstleistungen

## Installation

```bash
npm install
npm run generate-types
npm run build
```

## Konfiguration

Setze die Umgebungsvariable `SEVDESK_API_TOKEN` mit deinem sevdesk API-Token:

```bash
export SEVDESK_API_TOKEN="dein-32-zeichen-hex-token"
```

Den API-Token findest du in sevdesk unter: Einstellungen → Benutzer → API-Token

## Verwendung

### Als MCP-Server

Füge den Server zu deiner Claude Desktop Konfiguration hinzu (`~/.config/claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "sevdesk": {
      "command": "node",
      "args": ["/pfad/zu/mcp-sevdesk/dist/index.js"],
      "env": {
        "SEVDESK_API_TOKEN": "dein-api-token"
      }
    }
  }
}
```

### Direkt ausführen

```bash
SEVDESK_API_TOKEN="dein-token" npm start
```

## Verfügbare Tools

### Kontakte

| Tool | Beschreibung |
|------|-------------|
| `list_contacts` | Alle Kontakte auflisten |
| `get_contact` | Einzelnen Kontakt abrufen |
| `create_contact` | Neuen Kontakt erstellen |
| `update_contact` | Kontakt aktualisieren |
| `delete_contact` | Kontakt löschen |

### Rechnungen

| Tool | Beschreibung |
|------|-------------|
| `list_invoices` | Alle Rechnungen auflisten (optional nach Kunde `contactId`) |
| `get_invoice` | Einzelne Rechnung abrufen (optional mit Positionen) |
| `get_invoice_positions` | Rechnungspositionen (Artikel, Menge, Preis, Summen) abrufen |

### Suche & Positionen

| Tool | Beschreibung |
|------|-------------|
| `search_invoices` | Rechnungen suchen |
| `search_orders` | Angebote (AN), Aufträge (AB) und Lieferscheine (LI) suchen |
| `search_credit_notes` | Gutschriften suchen |
| `search_vouchers` | Belege suchen (Lieferant, Beschreibung, Buchungstext, Einnahme/Ausgabe) |
| `search_contacts` | Kontakte suchen (Name, Person, Kundennummer, Beschreibung, USt-/Steuernummer, Kategorie) |
| `get_order_positions` | Positionen eines Angebots/Auftrags/Lieferscheins |
| `get_credit_note_positions` | Positionen einer Gutschrift |

Alle `search_*`-Tools für Vorgänge kennen dieselben Filter und lassen sich frei kombinieren:

- **Kunde/Lieferant**: `contactId` oder `customerName` (Teiltext)
- **Artikel**: `partId` oder `articleText` (Teiltext in Artikelname, Positionstext bzw. Buchungstext)
- **Nummer** (`number`, Teiltext), **Freitext** (`text`: Betreff, Kopf-/Fußtext, Adresse, interne Notiz)
- **Status**: einzelner Code oder Liste, **Zeitraum**: `startDate`/`endDate` (`YYYY-MM-DD`)
- **Betrag**: `minAmount`/`maxAmount`, wahlweise `amountType: "net"`
- nur Rechnungen: `invoiceType` (RE, SR, MA, …), `onlyOverdue` (offen und Zahlungsziel überschritten)
- nur Aufträge: `orderType`, nur Belege: `creditDebit`
- **Sortierung** (`sortBy`: date/amount/number, `sortOrder`), **Paging** (`limit`, `offset` → `nextOffset`)

Das Ergebnis enthält standardmäßig die Positionen jedes Vorgangs (passende Positionen sind mit `matches: true` markiert), die Summen über alle Treffer (`totals.sumNet`/`sumGross`) und bei Artikelsuche Menge und Nettowert der passenden Positionen (`totals.matchingPositions`). sevdesk filtert serverseitig nur Status, Datum, Kunde und (bei Rechnungen) Artikel-ID; alles andere filtert der Server nach dem seitenweisen Lesen, begrenzt auf 5.000 Vorgänge bzw. 20.000 Positionen pro Suche (`truncated: true`, wenn die Grenze erreicht wurde).
| `get_invoice_pdf` | Rechnung als PDF abrufen |
| `send_invoice_by_email` | Rechnung per E-Mail versenden |
| `mark_invoice_as_sent` | Rechnung als versendet markieren |
| `book_invoice` | Rechnung als bezahlt buchen |
| `cancel_invoice` | Rechnung stornieren |

### Belege (Voucher)

| Tool | Beschreibung |
|------|-------------|
| `list_vouchers` | Alle Belege auflisten |
| `get_voucher` | Einzelnen Beleg abrufen |
| `book_voucher` | Beleg als bezahlt buchen |
| `get_voucher_positions` | Belegpositionen abrufen |
| `upload_voucher_file` | Belegdatei hochladen |

### Bankkonten

| Tool | Beschreibung |
|------|-------------|
| `list_check_accounts` | Alle Bankkonten auflisten |
| `get_check_account` | Einzelnes Bankkonto abrufen |
| `get_check_account_balance` | Kontostand abrufen |
| `list_transactions` | Transaktionen auflisten |
| `get_transaction` | Einzelne Transaktion abrufen |
| `create_transaction` | Neue Transaktion erstellen |
| `set_transaction_private` | Umsatz als privat markieren bzw. zurück auf offen setzen |

### Artikel

| Tool | Beschreibung |
|------|-------------|
| `list_parts` | Alle Artikel auflisten |
| `get_part` | Einzelnen Artikel abrufen |
| `create_part` | Neuen Artikel erstellen |
| `update_part` | Artikel aktualisieren |
| `get_part_stock` | Lagerbestand abrufen |

## Remote-Server mit OAuth (Docker / Plesk)

Dieser Fork kann zusätzlich als **Remote-MCP-Server** (Streamable HTTP) laufen – z. B. als Custom Connector in claude.ai.
Er bringt einen eigenen OAuth-2.1-Autorisierungsserver mit (Dynamic Client Registration, PKCE, Refresh-Token-Rotation)
und eine **Freigabeseite**, auf der der Benutzer nach dem Login auswählt, welche Rechte der Client bekommt.

### Zwei Betriebsarten

| | **Firmen-Modus** (`SEVDESK_API_TOKEN` gesetzt) | **Mandanten-Modus** (`SEVDESK_API_TOKEN` leer) |
|---|---|---|
| sevdesk-Konto | ein festes Firmenkonto | jede Firma bringt ihren eigenen API-Key mit |
| Benutzer | nur vom Server-Admin angelegt (`ADMIN_*`, `users.json`) | Selbstregistrierung: wer einen gültigen sevdesk-Key hat, wird Admin **seiner** Firma |
| Unterbenutzer | – | legt der Firmen-Admin unter `https://…/admin` an (Benutzername, Passwort, Rechte) |
| Trennung | – | Firmen sind vollständig getrennt; Unterbenutzer arbeiten nur mit dem Key ihrer Firma |

Im Mandanten-Modus:
- Firmen-Admin: beim Verbinden im MCP-Client den **eigenen sevdesk-API-Key** eingeben (sevdesk → Einstellungen → Benutzer → API-Token;
  nur sevdesk-Administratoren haben einen). Unter `/admin` mit demselben Key Unterbenutzer verwalten.
- Unterbenutzer: beim Verbinden **Benutzername + Passwort** eingeben.
- Keys werden mit AES-256-GCM verschlüsselt gespeichert. Den Schlüssel am besten per `ENCRYPTION_KEY` setzen
  (z. B. `openssl rand -base64 32`); sonst wird er automatisch in `/data/encryption.key` erzeugt – dann liegen Schlüssel und
  verschlüsselte Keys auf demselben Volume.
- Mit `ALLOWED_SEVDESK_CLIENT_IDS=12345,67890` lässt sich der Server auf bestimmte sevdesk-Firmen beschränken
  (ohne diese Variable kann **jede** sevdesk-Firma den Server nutzen). `SELF_REGISTRATION=false` schaltet den Modus ganz ab.
- Wird ein Unterbenutzer gelöscht oder sein Passwort geändert, sind seine Verbindungen sofort ungültig.
- Eine Firma gehört dem Key, mit dem sie unter `/admin` angelegt wurde. Andere Admins derselben Firma können sie nur
  übernehmen, wenn dieser Key in sevdesk ungültig geworden ist. Unter `/admin` lässt sich der Key ersetzen
  (z. B. nach Erneuerung) oder die Firma samt Key, Unterbenutzern und Verbindungen entfernen.
- Limits: `MAX_TENANTS` (Standard 100), `MAX_USERS_PER_TENANT` (Standard 50).

### Berechtigungen (Scopes)

| Scope | Tools |
|-------|-------|
| `sevdesk:read` | alle `list_*` / `get_*` Tools sowie alle `search_*` Tools |
| `sevdesk:write` | Kontakte/Artikel/Tags anlegen und ändern, Belegdatei hochladen |
| `sevdesk:booking` | `book_invoice`, `book_voucher`, `cancel_invoice`, `mark_invoice_as_sent`, `create_transaction`, `set_transaction_private` |
| `sevdesk:email` | `send_invoice_by_email` |
| `sevdesk:delete` | `delete_contact`, `delete_tag` |

Auf der Freigabeseite sind *Buchen*, *E-Mail* und *Löschen* nie vorausgewählt.
Ein Client sieht nur Tools der freigegebenen Scopes; alle anderen sind weder gelistet noch aufrufbar.
Pro Benutzer wird festgelegt, welche Scopes er maximal freigeben darf. Wird einem Benutzer später ein Recht entzogen,
gilt das sofort auch für bereits ausgestellte Tokens.

Lokal (stdio) lässt sich das gleiche Modell mit `SEVDESK_SCOPES="sevdesk:read"` nutzen.

### Benutzer

Einfachster Fall – ein Admin über Umgebungsvariablen (`ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, optional `ADMIN_SCOPES`).

Mehrere Benutzer über `/data/users.json`:

```json
[
  { "username": "michael", "password_hash": "scrypt$…",
    "scopes": ["sevdesk:read", "sevdesk:write", "sevdesk:booking", "sevdesk:email", "sevdesk:delete"] },
  { "username": "steuerberater", "password_hash": "scrypt$…", "scopes": ["sevdesk:read"], "sevdesk_token": "eigener-sevdesk-token" }
]
```

Der sevdesk-API-Key kommt aus der Umgebungsvariable `SEVDESK_API_TOKEN` und gilt für alle Benutzer.
Optional kann ein Benutzer mit `"sevdesk_token"` einen eigenen Key bekommen oder mit `"use_shared_token": false`
vom gemeinsamen Key ausgeschlossen werden. Eine Passwortänderung macht bestehende Tokens des Benutzers ungültig.

Passwort-Hash erzeugen (Eingabe wird nicht angezeigt):

```bash
docker run --rm -it mkrasselt1/mcp-sevdesk node dist/cli/hash-password.js
```

In einer `.env`-Datei für `docker compose` jedes `$` im Hash als `$$` schreiben.

Nach Änderungen an `users.json`: Container neu starten oder `docker kill -s HUP mcp-sevdesk`.

### Image bauen und zu Docker Hub pushen

```bash
docker login
docker build -t mkrasselt1/mcp-sevdesk:1.4.0 -t mkrasselt1/mcp-sevdesk:latest .
docker push mkrasselt1/mcp-sevdesk:1.4.0
docker push mkrasselt1/mcp-sevdesk:latest
```

Das Image enthält keine Secrets – alle Zugangsdaten
kommen erst zur Laufzeit über Umgebungsvariablen. Alternativ baut der GitHub-Workflow `docker.yml` automatisch nach GHCR
(`ghcr.io/mkrasselt1/mcp-sevdesk-docker`).

### Deployment in Plesk

1. **Subdomain** anlegen, z. B. `sevdesk-mcp.example.de`, und ein Let's-Encrypt-Zertifikat aktivieren.
2. **Plesk → Docker → Image suchen**: `mkrasselt1/mcp-sevdesk` → *Ausführen*. In den Container-Einstellungen:
   - **Automatischer Start nach Neustart:** an
   - **Portzuordnung:** „Automatische Portzuordnung“ **aus**, manuell `3000` → externer Port z. B. `3000`
     und Haken bei **„Nur lokal verfügbar“** bzw. an `127.0.0.1` binden – der Port darf nicht öffentlich erreichbar sein
   - **Volume-Zuordnung:** Host-Verzeichnis, z. B. `/var/lib/mcp-sevdesk` → Container `/data`
     (vorher auf dem Server: `mkdir -p /var/lib/mcp-sevdesk && chown 1000:1000 /var/lib/mcp-sevdesk`)
   - **Umgebungsvariablen** (siehe [`.env.example`](.env.example)), mindestens:
     `PUBLIC_URL=https://sevdesk-mcp.example.de`, `SEVDESK_API_TOKEN`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`,
     und für E-Mail-Versand `EMAIL_ALLOWED_RECIPIENTS`
   Alternativ: `docker-compose.yml` + `.env` auf den Server kopieren und `docker compose up -d`.
3. **Domain → Docker Proxy Rules** (bzw. „Docker-Proxyregeln“) → Regel hinzufügen: URL `/`, Container `mcp-sevdesk`, Port `3000`.
4. Prüfen: `https://sevdesk-mcp.example.de/.well-known/oauth-protected-resource/mcp` liefert JSON.
5. **claude.ai** → Einstellungen → Connectors → *Custom Connector hinzufügen* → URL `https://sevdesk-mcp.example.de/mcp`.
   Beim Verbinden erscheint die Login- und Freigabeseite; dort die gewünschten Rechte anhaken.

Wichtige Variablen: siehe [`.env.example`](.env.example). Sicherheitsbewertung: [`SECURITY-REVIEW.md`](SECURITY-REVIEW.md).

## API-Referenz

Dieser Server basiert auf der offiziellen sevdesk API v1. Weitere Informationen zur API findest du in der [sevdesk API-Dokumentation](https://api.sevdesk.de/).

## Offline-Prüfungen

Nach `npm ci --ignore-scripts` und `npm run generate-types` führt `npm run test:offline` Build und MCP-Protokolltests aus. Alle 43 Tools werden mit synthetischem Token und abgefangenem HTTP geprüft, einschließlich Schreibaktionen, ungültigen Eingaben und API-Fehlern. Es werden keine echten Kontakte, Rechnungen oder Buchungen verändert und keine E-Mails versandt.

CI prüft dies unter Node 22 und 24 sowie mit `npm audit --audit-level=moderate`. `npm test` bleibt die bestehende Integrationstestsuite; ihre Tests werden ohne `SEVDESK_API_TOKEN` übersprungen und ersetzen keine Offline-Prüfung.

## Lizenz

MIT
