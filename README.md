# mcp-sevdesk

[![Docker Hub](https://img.shields.io/docker/v/mkrasselt1/mcp-sevdesk?sort=semver&label=Docker%20Hub&logo=docker)](https://hub.docker.com/r/mkrasselt1/mcp-sevdesk)
[![Docker Pulls](https://img.shields.io/docker/pulls/mkrasselt1/mcp-sevdesk?logo=docker)](https://hub.docker.com/r/mkrasselt1/mcp-sevdesk)
[![CI](https://github.com/mkrasselt1/mcp-sevdesk-docker/actions/workflows/ci.yml/badge.svg)](https://github.com/mkrasselt1/mcp-sevdesk-docker/actions/workflows/ci.yml)

Ein MCP (Model Context Protocol) Server für die sevdesk API. Ermöglicht die Integration von sevdesk-Buchhaltungsfunktionen in Claude und andere MCP-kompatible Anwendungen.

**Docker-Image:** [`mkrasselt1/mcp-sevdesk`](https://hub.docker.com/r/mkrasselt1/mcp-sevdesk) auf Docker Hub
(alternativ [`ghcr.io/mkrasselt1/mcp-sevdesk-docker`](https://github.com/mkrasselt1/mcp-sevdesk-docker/pkgs/container/mcp-sevdesk-docker)) ·
**Quellcode:** [github.com/mkrasselt1/mcp-sevdesk-docker](https://github.com/mkrasselt1/mcp-sevdesk-docker)

## Schnellstart mit Docker

```bash
docker pull mkrasselt1/mcp-sevdesk:latest
# docker-compose.yml und .env (aus .env.example) in einen Ordner legen, dann:
docker compose up -d
```

Details zu Betrieb, Benutzern und Plesk: siehe [Remote-Server mit OAuth](#remote-server-mit-oauth-docker--plesk).

## Features

Der Server deckt die komplette sevdesk-API (v1, 151 Endpunkte) mit 165 Tools ab:

- **Suche** über Rechnungen, Angebote/Aufträge/Lieferscheine, Gutschriften, Belege und Kontakte – nach Kunde, Artikel, Text, Status, Zeitraum und Betrag, jeweils mit Positionen und Summen
- **Rechnungen, Angebote/Aufträge/Lieferscheine, Gutschriften**: Entwürfe anlegen und ändern, Positionen hinzufügen/ändern/entfernen, umwandeln (Angebot → Auftrag → Lieferschein → Rechnung, Rechnung → Gutschrift), Mahnungen, PDF/XML, versenden, buchen, zurücksetzen, stornieren, festschreiben
- **Belege (Voucher)**: mit Buchungszeilen und Belegdatei anlegen und ändern, buchen, zurücksetzen, festschreiben; Kontierungshilfe (Buchungskonten je Steuerregel)
- **Kontakte**: inkl. Adressen, E-Mail/Telefon/Web, eigenen Feldern, Debitoren-/Kreditorennummern und Kundennummern-Vergabe
- **Bankkonten**: Konten anlegen/ändern/löschen, Umsätze anlegen, ändern, zuordnen, privat markieren, festschreiben
- **Artikel und Tags**
- **Exporte & Berichte**: DATEV (CSV/XML), CSV/ZIP-Exporte und PDF-Listen
- **Einstellungen**: Vorlagen, Briefpapier, Platzhalter, DATEV-Exporteinstellungen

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
# optional: sevdesk-Benutzer (SevUser-ID), der als Ansprechpartner in neuen Rechnungen/Angeboten/Gutschriften steht
export SEVDESK_CONTACT_PERSON_ID="123456"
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

### Entwürfe & Positionen

| Tool | Beschreibung |
|------|-------------|
| `create_invoice` / `create_order` / `create_credit_note` | Entwurf mit Positionen anlegen (Artikel per `partId` übernimmt Name, Preis, Steuersatz, Einheit) |
| `update_invoice` / `update_order` / `update_credit_note` | Kopfdaten ändern (Datum, Kunde, Texte, Adresse, Zahlungsziel, …) |
| `add_*_positions` / `update_*_position` / `remove_*_positions` | Positionen hinzufügen, ändern, entfernen (für `invoice`, `order`, `credit_note`) |
| `create_voucher` / `update_voucher` | Beleg mit Buchungszeilen (und hochgeladener Datei) anlegen/ändern |
| `add_voucher_positions` / `remove_voucher_positions` | Buchungszeilen hinzufügen/entfernen |

Rechnungen und Gutschriften lassen sich nur als Entwurf (Status 100) bearbeiten, Angebote/Aufträge bis sie abgerechnet sind;
Festgeschriebenes wird nie verändert. Als Ansprechpartner (`contactPerson`) wird `contactPersonId`, sonst `SEVDESK_CONTACT_PERSON_ID`,
sonst der Ansprechpartner eines vorhandenen Dokuments verwendet.

### Vorgangs-Aktionen

| Bereich | Tools |
|---------|-------|
| Rechnungen | `create_invoice_from_order`, `create_invoice_reminder`, `reset_invoice_to_draft`, `reset_invoice_to_open`, `enshrine_invoice`, `render_invoice`, `change_invoice_parameter`, `get_invoice_is_partially_paid`, `get_invoice_xml` |
| Angebote/Aufträge | `list_orders`, `get_order`, `delete_order`, `get_order_pdf`, `send_order_by_email`, `mark_order_as_sent`, `change_order_parameter`, `get_order_discounts`, `get_order_related_objects`, `create_contract_note_from_order`, `create_packing_list_from_order`, `get_order_position` |
| Gutschriften | `list_credit_notes`, `get_credit_note`, `delete_credit_note`, `create_credit_note_from_invoice`, `create_credit_note_from_voucher`, `get_credit_note_pdf`, `send_credit_note_by_email`, `mark_credit_note_as_sent`, `send_credit_note_by_print`, `book_credit_note`, `change_credit_note_parameter`, `reset_credit_note_to_draft`, `reset_credit_note_to_open`, `enshrine_credit_note` |
| Belege | `reset_voucher_to_draft`, `reset_voucher_to_open`, `enshrine_voucher` |

### Kontakt-Details

| Bereich | Tools |
|---------|-------|
| Kundennummern & Suche | `get_next_customer_number`, `check_customer_number_availability`, `find_contacts_by_custom_field_value`, `get_contact_tabs_item_count` |
| Adressen | `list_contact_addresses`, `get_contact_address`, `create_contact_address`, `update_contact_address`, `delete_contact_address` |
| E-Mail/Telefon/Web | `list_communication_ways`, `get_communication_way`, `create_communication_way`, `update_communication_way`, `delete_communication_way`, `list_communication_way_keys` |
| Debitoren/Kreditoren | `list_accounting_contacts`, `get_accounting_contact`, `create_accounting_contact`, `update_accounting_contact`, `delete_accounting_contact` |
| Eigene Felder | `list_contact_custom_fields`, `get_contact_custom_field`, `create_contact_custom_field`, `update_contact_custom_field`, `delete_contact_custom_field`, `list_contact_custom_field_settings`, `get_contact_custom_field_setting`, `create_contact_custom_field_setting`, `update_contact_custom_field_setting`, `delete_contact_custom_field_setting`, `get_contact_custom_field_setting_reference_count` |

### Bankkonten, Kontierung & Einstellungen

| Bereich | Tools |
|---------|-------|
| Bankkonten | `create_clearing_account`, `create_file_import_account`, `update_check_account`, `delete_check_account` |
| Umsätze | `update_transaction`, `delete_transaction`, `enshrine_transaction` |
| Kontierungshilfe | `get_receipt_guidance_all_accounts`, `get_receipt_guidance_for_account_number`, `get_receipt_guidance_for_tax_rule`, `get_receipt_guidance_for_revenue`, `get_receipt_guidance_for_expense` |
| Sonstiges | `get_text_placeholders`, `get_bookkeeping_system_version`, `list_letterpapers`, `list_document_templates`, `update_export_config` |

### Exporte & Berichte

| Tool | Beschreibung |
|------|-------------|
| `export_invoices_csv`, `export_invoices_zip`, `export_credit_notes_csv`, `export_vouchers_csv`, `export_vouchers_zip`, `export_transactions_csv`, `export_contacts_csv` | CSV/ZIP-Exporte (base64) mit Filtern für Zeitraum, Kontakt, Betrag, Typ |
| `export_datev_csv`, `create_datev_csv_zip_export_job`, `create_datev_xml_zip_export_job` | DATEV-Export (schreibt dabei nie fest) |
| `generate_export_download_hash`, `get_export_progress`, `get_export_job_download_info` | Fortschritt und Download von Export-Jobs |
| `report_invoice_list`, `report_order_list`, `report_voucher_list`, `report_contact_list` | Listen als PDF (base64) |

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
| `sevdesk:write` | Entwürfe und Positionen (Rechnung, Angebot/Auftrag, Gutschrift, Beleg) anlegen und ändern, Umwandlungen, Mahnungen, Kontakte inkl. Details, Artikel, Tags, Bankkonten, Vorlagen und Exporteinstellungen ändern, Belegdatei hochladen |
| `sevdesk:booking` | buchen (`book_*`), stornieren, als versendet festschreiben (`mark_invoice_as_sent`, `mark_credit_note_as_sent`, `send_credit_note_by_print`), zurücksetzen (`reset_*`), Umsätze anlegen/ändern/privat markieren |
| `sevdesk:email` | `send_invoice_by_email`, `send_order_by_email`, `send_credit_note_by_email` |
| `sevdesk:delete` | alle `delete_*` Tools |
| `sevdesk:enshrine` | `enshrine_invoice`, `enshrine_credit_note`, `enshrine_voucher`, `enshrine_transaction` – **unwiderruflich** |

Auf der Freigabeseite sind *Buchen*, *E-Mail*, *Löschen* und *Festschreiben* nie vorausgewählt. Benutzer aus der Benutzerliste dürfen *Festschreiben* nur freigeben, wenn `sevdesk:enshrine` bei ihnen eingetragen ist.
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

### Image-Quellen

| Registry | Image | Aktualisierung |
|----------|-------|----------------|
| Docker Hub | [`mkrasselt1/mcp-sevdesk`](https://hub.docker.com/r/mkrasselt1/mcp-sevdesk) (`latest`, Version wie `2.0.0`, `sha-…`) | automatisch bei jedem Push auf `master`, sobald die Secrets `DOCKERHUB_USERNAME` und `DOCKERHUB_TOKEN` im GitHub-Repo hinterlegt sind; sonst manuell (siehe unten) |
| GitHub Container Registry | [`ghcr.io/mkrasselt1/mcp-sevdesk-docker`](https://github.com/mkrasselt1/mcp-sevdesk-docker/pkgs/container/mcp-sevdesk-docker) (`latest`, Version, `sha-…`) | automatisch bei jedem Push auf `master` |

Beide werden vom Workflow `docker.yml` erst nach bestandenen Tests gebaut. Für Docker Hub einmalig einrichten:
1. Docker Hub → *Account settings → Personal access tokens* → Token mit *Read & Write* anlegen.
2. GitHub → Repository → *Settings → Secrets and variables → Actions* → `DOCKERHUB_USERNAME` (z. B. `mkrasselt1`) und `DOCKERHUB_TOKEN` anlegen.
3. Workflow *Docker image* unter *Actions* einmal manuell starten (*Run workflow*) oder auf `master` pushen.

`docker-compose.yml` nutzt standardmäßig `mkrasselt1/mcp-sevdesk:latest`; mit `MCP_IMAGE=ghcr.io/mkrasselt1/mcp-sevdesk-docker:latest`
in der `.env` wird stattdessen das automatisch gebaute GHCR-Image verwendet. Welche Version gerade läuft, steht beim Start im Container-Log
(`docker logs mcp-sevdesk`).

### Image von Hand bauen und zu Docker Hub pushen

Nur nötig ohne die Secrets oben. Version aus `package.json` übernehmen (z. B. `2.0.0`):

```bash
docker login
docker build -t mkrasselt1/mcp-sevdesk:2.0.0 -t mkrasselt1/mcp-sevdesk:latest .
docker push mkrasselt1/mcp-sevdesk:2.0.0
docker push mkrasselt1/mcp-sevdesk:latest
```

Das Image enthält keine Secrets – alle Zugangsdaten kommen erst zur Laufzeit über Umgebungsvariablen.

### Auf eine neue Version aktualisieren

Im Ordner mit `docker-compose.yml`:

```bash
docker compose pull
docker compose up -d
```

In Plesk: *Docker → Container → mcp-sevdesk → Neu erstellen* bzw. das Image neu ziehen. Die Daten (Benutzer, Tokens) liegen im Volume
`mcp-sevdesk-data` und bleiben erhalten.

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

Nach `npm ci --ignore-scripts` und `npm run generate-types` führt `npm run test:offline` Build und MCP-Protokolltests aus. Alle 165 Tools werden mit synthetischem Token und abgefangenem HTTP geprüft, einschließlich Schreibaktionen, ungültigen Eingaben und API-Fehlern. Es werden keine echten Kontakte, Rechnungen oder Buchungen verändert und keine E-Mails versandt.

CI prüft dies unter Node 22 und 24 sowie mit `npm audit --audit-level=moderate`. `npm test` bleibt die bestehende Integrationstestsuite; ihre Tests werden ohne `SEVDESK_API_TOKEN` übersprungen und ersetzen keine Offline-Prüfung.

## Lizenz

MIT
