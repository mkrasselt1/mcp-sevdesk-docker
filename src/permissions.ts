/**
 * Permission model: every tool belongs to exactly one scope.
 * OAuth clients only see and can only call tools whose scope was granted
 * on the consent screen (and that the logged-in user is allowed to grant).
 */

export const SCOPES = {
  "sevdesk:read": {
    label: "Lesen",
    description: "Kontakte, Rechnungen, Belege, Bankkonten, Umsätze, Artikel und Tags ansehen",
  },
  "sevdesk:write": {
    label: "Anlegen & Bearbeiten",
    description: "Kontakte, Artikel und Tags anlegen/ändern, Belegdateien hochladen",
  },
  "sevdesk:booking": {
    label: "Buchen & Stornieren",
    description: "Rechnungen/Belege als bezahlt buchen, Rechnungen stornieren oder als versendet festschreiben, Bankumsätze anlegen oder als privat markieren",
  },
  "sevdesk:email": {
    label: "E-Mails versenden",
    description: "Rechnungen per E-Mail an Dritte versenden",
  },
  "sevdesk:delete": {
    label: "Löschen",
    description: "Kontakte und Tags endgültig löschen",
  },
} as const;

export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

export function isScope(value: string): value is Scope {
  return Object.prototype.hasOwnProperty.call(SCOPES, value);
}

/** Parses a space/comma separated scope list, dropping unknown values. */
export function parseScopes(value: string | undefined | null): Scope[] {
  if (!value) return [];
  return [...new Set(value.split(/[\s,]+/).filter(isScope))];
}

/** Maps each tool to its scope. Typed against the tool registry, so a new tool without a scope fails to compile. */
export const TOOL_SCOPES = {
  // contacts
  list_contacts: "sevdesk:read",
  get_contact: "sevdesk:read",
  create_contact: "sevdesk:write",
  update_contact: "sevdesk:write",
  delete_contact: "sevdesk:delete",
  // invoices
  list_invoices: "sevdesk:read",
  get_invoice: "sevdesk:read",
  get_invoice_pdf: "sevdesk:read",
  // search
  search_invoices: "sevdesk:read",
  search_orders: "sevdesk:read",
  search_credit_notes: "sevdesk:read",
  search_vouchers: "sevdesk:read",
  search_contacts: "sevdesk:read",
  get_invoice_positions: "sevdesk:read",
  get_order_positions: "sevdesk:read",
  get_credit_note_positions: "sevdesk:read",
  send_invoice_by_email: "sevdesk:email",
  mark_invoice_as_sent: "sevdesk:booking",
  book_invoice: "sevdesk:booking",
  cancel_invoice: "sevdesk:booking",
  // vouchers
  list_vouchers: "sevdesk:read",
  get_voucher: "sevdesk:read",
  book_voucher: "sevdesk:booking",
  get_voucher_positions: "sevdesk:read",
  upload_voucher_file: "sevdesk:write",
  // accounts
  list_check_accounts: "sevdesk:read",
  get_check_account: "sevdesk:read",
  get_check_account_balance: "sevdesk:read",
  list_transactions: "sevdesk:read",
  get_transaction: "sevdesk:read",
  create_transaction: "sevdesk:booking",
  set_transaction_private: "sevdesk:booking",
  // parts
  list_parts: "sevdesk:read",
  get_part: "sevdesk:read",
  create_part: "sevdesk:write",
  update_part: "sevdesk:write",
  get_part_stock: "sevdesk:read",
  // tags
  list_tags: "sevdesk:read",
  get_tag: "sevdesk:read",
  create_tag: "sevdesk:write",
  update_tag: "sevdesk:write",
  delete_tag: "sevdesk:delete",
  list_tag_relations: "sevdesk:read",
} as const satisfies Record<string, Scope>;
