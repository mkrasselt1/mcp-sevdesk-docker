import { z } from "zod";
import type { SevdeskClient } from "../client.js";

/**
 * Generic search over sevdesk documents (invoices, orders, credit notes, vouchers) and their line items.
 *
 * sevdesk itself only filters by status, number, date range and contact. Everything else (customer name,
 * free text, amounts, articles, overdue, ...) is filtered here after reading the lists page by page,
 * bounded by scan limits so a single search cannot run away.
 */

/** Page size used when scanning sevdesk lists. */
const PAGE_SIZE = 500;
/** Upper bound for documents scanned per search. */
const MAX_DOC_SCAN = 5000;
/** Upper bound for positions scanned per search. */
const MAX_POSITION_SCAN = 20000;
/** Above this many candidates, position filters scan all positions once instead of loading them per document. */
const PER_DOC_THRESHOLD = 100;
/** Parallel requests when loading positions per document. */
const CONCURRENCY = 5;

type Obj = Record<string, any>;

const dateSchema = z.string().regex(/^(\d{9,11}|\d{4}-\d{2}-\d{2})$/);

/** Converts YYYY-MM-DD or a Unix timestamp to a Unix timestamp (seconds). */
export function toUnix(value: string | undefined, endOfDay = false): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const ms = Date.parse(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid date: ${value}`);
  return Math.floor(ms / 1000);
}

function check<T>(result: { data?: T; error?: unknown }): T {
  if (result.error) throw new Error(JSON.stringify(result.error));
  return result.data as T;
}

type PageFetcher = (limit: number, offset: number) => Promise<{ objects?: Obj[] }>;

/** Reads all pages of a sevdesk list endpoint up to `max` objects. */
async function scan(fetchPage: PageFetcher, max: number) {
  const objects: Obj[] = [];
  let truncated = false;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = (await fetchPage(PAGE_SIZE, offset)).objects ?? [];
    objects.push(...page);
    if (page.length < PAGE_SIZE) break;
    if (objects.length >= max) {
      truncated = true;
      break;
    }
  }
  return { objects, truncated };
}

/** Runs `fn` over `items` with limited concurrency, preserving order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

const norm = (s: unknown) => String(s ?? "").toLowerCase();
const num = (s: unknown) => (s === null || s === undefined || s === "" ? undefined : Number(s));
const round2 = (n: number) => Math.round(n * 100) / 100;

function contactName(c: Obj | undefined): string {
  if (!c || typeof c !== "object") return "";
  return c.name || [c.surename, c.familyname].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Document types
// ---------------------------------------------------------------------------

interface DocType {
  /** List endpoint, e.g. /Invoice */
  listPath: string;
  /** Position endpoint, e.g. /InvoicePos */
  posPath: string;
  /** Query key of the parent in the position endpoint, e.g. invoice -> invoice[id] */
  posParent: string;
  /** objectName of the parent, e.g. Invoice */
  objectName: string;
  /** Field holding the document number (if any) */
  numberField?: string;
  /** Server-side query param for an exact number filter */
  numberQuery?: string;
  /** Field holding the document date */
  dateField: string;
  /** Whether the position endpoint can filter by part[id] server side */
  posPartFilter?: boolean;
  /** Customer/supplier display name */
  party: (doc: Obj) => string;
  /** Fields searched by the free-text filter */
  textFields: string[];
  /** Fields of a position searched by the article filter */
  posTextFields: string[];
  /** Compact view of a document */
  summarize: (doc: Obj) => Obj;
}

/** Compact, model-friendly view of a line item of an invoice, order or credit note. */
export function summarizePosition(p: Obj) {
  return {
    id: p.id,
    positionNumber: p.positionNumber,
    name: p.name,
    text: p.text || undefined,
    quantity: p.quantity,
    unity: p.unity?.id,
    priceNet: p.priceNet ?? p.price,
    priceGross: p.priceGross,
    taxRate: p.taxRate,
    discount: p.discount || undefined,
    optional: p.optional || undefined,
    sumNet: p.sumNetAccounting ?? p.sumNet,
    sumGross: p.sumGrossAccounting ?? p.sumGross,
    partId: p.part?.id,
  };
}

/** Compact view of a voucher position (booking line). */
function summarizeVoucherPosition(p: Obj) {
  return {
    id: p.id,
    comment: p.comment || undefined,
    accountDatev: p.accountDatev?.id,
    accountingType: p.accountingType?.id,
    taxRate: p.taxRate,
    sumNet: p.sumNetAccounting ?? p.sumNet,
    sumTax: p.sumTaxAccounting ?? p.sumTax,
    sumGross: p.sumGrossAccounting ?? p.sumGross,
  };
}

const salesParty = (d: Obj) => d.addressName || contactName(d.contact) || String(d.address ?? "").split("\n")[0] || "";
const salesText = ["header", "headText", "footText", "address", "customerInternalNote"];

/** Due date (Unix seconds) of an invoice: invoiceDate + timeToPay days. */
function dueDate(inv: Obj): number | undefined {
  const date = Date.parse(inv.invoiceDate ?? "");
  if (Number.isNaN(date)) return undefined;
  return Math.floor(date / 1000) + (num(inv.timeToPay) ?? 0) * 86400;
}

const commonSummary = (d: Obj, number: string | undefined, date: string, party: string) => ({
  id: d.id,
  number,
  date,
  status: d.status,
  customer: party,
  contactId: d.contact?.id,
  header: d.header || undefined,
  sumNet: d.sumNet,
  sumGross: d.sumGross,
  currency: d.currency,
});

const DOC_TYPES = {
  invoice: {
    listPath: "/Invoice",
    posPath: "/InvoicePos",
    posParent: "invoice",
    objectName: "Invoice",
    numberField: "invoiceNumber",
    numberQuery: "invoiceNumber",
    dateField: "invoiceDate",
    posPartFilter: true,
    party: salesParty,
    textFields: salesText,
    posTextFields: ["name", "text"],
    summarize: (d: Obj) => {
      const due = dueDate(d);
      return {
        ...commonSummary(d, d.invoiceNumber, d.invoiceDate, salesParty(d)),
        invoiceType: d.invoiceType,
        paidAmount: d.paidAmount,
        payDate: d.payDate || undefined,
        dueDate: due ? new Date(due * 1000).toISOString().slice(0, 10) : undefined,
        overdue: String(d.status) === "200" && due !== undefined && due < Date.now() / 1000 ? true : undefined,
        dunningLevel: num(d.dunningLevel) || undefined,
      };
    },
  },
  order: {
    listPath: "/Order",
    posPath: "/OrderPos",
    posParent: "order",
    objectName: "Order",
    numberField: "orderNumber",
    numberQuery: "orderNumber",
    dateField: "orderDate",
    party: salesParty,
    textFields: salesText,
    posTextFields: ["name", "text"],
    summarize: (d: Obj) => ({ ...commonSummary(d, d.orderNumber, d.orderDate, salesParty(d)), orderType: d.orderType }),
  },
  creditNote: {
    listPath: "/CreditNote",
    posPath: "/CreditNotePos",
    posParent: "creditNote",
    objectName: "CreditNote",
    numberField: "creditNoteNumber",
    numberQuery: "creditNoteNumber",
    dateField: "creditNoteDate",
    party: salesParty,
    textFields: salesText,
    posTextFields: ["name", "text"],
    summarize: (d: Obj) => commonSummary(d, d.creditNoteNumber, d.creditNoteDate, salesParty(d)),
  },
  voucher: {
    listPath: "/Voucher",
    posPath: "/VoucherPos",
    posParent: "voucher",
    objectName: "Voucher",
    dateField: "voucherDate",
    party: (d: Obj) => d.supplierName || contactName(d.supplier) || "",
    textFields: ["description", "supplierName"],
    posTextFields: ["comment"],
    summarize: (d: Obj) => ({
      id: d.id,
      description: d.description,
      date: d.voucherDate,
      status: d.status,
      supplier: d.supplierName || contactName(d.supplier) || undefined,
      contactId: d.supplier?.id,
      creditDebit: d.creditDebit,
      voucherType: d.voucherType,
      sumNet: d.sumNet,
      sumGross: d.sumGross,
      paidAmount: d.paidAmount,
      payDate: d.payDate || undefined,
      paymentDeadline: d.paymentDeadline || undefined,
      currency: d.currency,
    }),
  },
} satisfies Record<string, DocType>;

type DocKind = keyof typeof DOC_TYPES;

async function fetchPositions(client: SevdeskClient, kind: DocKind, docId: number | string): Promise<Obj[]> {
  const t: DocType = DOC_TYPES[kind];
  const data = check(
    await client.GET(t.posPath as any, {
      params: { query: { [`${t.posParent}[id]`]: Number(docId), [`${t.posParent}[objectName]`]: t.objectName, limit: 1000 } as any },
    } as any),
  ) as { objects?: Obj[] };
  return (data.objects ?? []).sort((a, b) => Number(a.positionNumber ?? 0) - Number(b.positionNumber ?? 0) || Number(a.id) - Number(b.id));
}

// ---------------------------------------------------------------------------
// Search schema (shared) + generic search
// ---------------------------------------------------------------------------

const statusSchema = z.string().regex(/^\d{2,4}$/);

const baseSearchShape = {
  contactId: z.number().int().positive().optional().describe("Only documents of this contact (customer/supplier ID)"),
  customerName: z.string().min(2).max(200).optional().describe("Customer/supplier name or part of it (case-insensitive)"),
  text: z.string().min(2).max(200).optional().describe("Free text in header, head/foot text, address, description or internal note (case-insensitive)"),
  articleText: z.string().min(2).max(200).optional().describe("Text in a line item (article name / position text / booking comment), case-insensitive, e.g. 'Kaffee'"),
  status: z.union([statusSchema, z.array(statusSchema).min(1).max(10)]).optional().describe("Status code or list of status codes"),
  startDate: dateSchema.optional().describe("Document date from (YYYY-MM-DD or Unix timestamp)"),
  endDate: dateSchema.optional().describe("Document date until (YYYY-MM-DD or Unix timestamp)"),
  minAmount: z.number().min(-1e9).max(1e9).optional().describe("Minimum total (gross unless amountType=net)"),
  maxAmount: z.number().min(-1e9).max(1e9).optional().describe("Maximum total (gross unless amountType=net)"),
  amountType: z.enum(["gross", "net"]).optional().describe("Which total minAmount/maxAmount refer to (default: gross)"),
  sortBy: z.enum(["date", "amount", "number"]).optional().describe("Sort field (default: date)"),
  sortOrder: z.enum(["desc", "asc"]).optional().describe("Sort order (default: desc = newest/largest first)"),
  includePositions: z.boolean().optional().describe("Include the line items of each document (default: true)"),
  limit: z.number().int().min(1).max(200).optional().describe("Maximum number of documents returned (default: 50)"),
  offset: z.number().int().min(0).optional().describe("Skip this many matches (for paging through results)"),
};

const salesSearchShape = {
  ...baseSearchShape,
  number: z.string().min(1).max(100).optional().describe("Document number or part of it (case-insensitive)"),
  partId: z.number().int().positive().optional().describe("Only documents containing this article (part ID)"),
};

type SearchParams = z.infer<z.ZodObject<typeof salesSearchShape>> & {
  invoiceType?: string[];
  onlyOverdue?: boolean;
  orderType?: "AN" | "AB" | "LI";
  creditDebit?: "C" | "D";
};

const asList = (v: string | string[] | undefined) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]);

async function searchDocuments(client: SevdeskClient, kind: DocKind, params: SearchParams) {
  const t: DocType = DOC_TYPES[kind];
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  const includePositions = params.includePositions ?? true;
  const articleText = params.articleText ? norm(params.articleText.trim()) : undefined;
  const customerText = params.customerName ? norm(params.customerName.trim()) : undefined;
  const freeText = params.text ? norm(params.text.trim()) : undefined;
  const numberText = params.number ? norm(params.number.trim()) : undefined;
  const statuses = asList(params.status);
  let truncated = false;

  const posMatches = (p: Obj): boolean => {
    if (params.partId && String(p.part?.id) !== String(params.partId)) return false;
    if (articleText && !t.posTextFields.some((f) => norm(p[f]).includes(articleText))) return false;
    return true;
  };
  const positionFilter = !!(params.partId || articleText);

  // 1. Article by part ID where sevdesk can filter it server side (invoices) -> document IDs.
  let partDocIds: Set<string> | undefined;
  if (params.partId && t.posPartFilter) {
    const res = await scan(
      async (lim, off) =>
        check(
          await client.GET(t.posPath as any, {
            params: { query: { "part[id]": params.partId, "part[objectName]": "Part", limit: lim, offset: off } as any },
          } as any),
        ) as { objects?: Obj[] },
      MAX_POSITION_SCAN,
    );
    truncated ||= res.truncated;
    partDocIds = new Set(res.objects.map((p) => String(p[t.posParent]?.id ?? "")).filter(Boolean));
    if (partDocIds.size === 0) return { matched: 0, returned: 0, offset, truncated, totals: { sumNet: 0, sumGross: 0 }, results: [] };
  }

  // 2. Document list with server-side filters.
  const query: Obj = {
    startDate: toUnix(params.startDate),
    endDate: toUnix(params.endDate, true),
    "contact[id]": params.contactId,
    "contact[objectName]": params.contactId ? "Contact" : undefined,
    status: statuses?.length === 1 ? Number(statuses[0]) : undefined,
    embed: kind === "voucher" ? "supplier" : "contact",
  };
  if (kind === "order" && params.orderType) query.orderType = params.orderType;
  if (kind === "voucher" && params.creditDebit) query.creditDebit = params.creditDebit;
  const docScan = await scan(
    async (lim, off) =>
      check(await client.GET(t.listPath as any, { params: { query: { ...query, limit: lim, offset: off } } } as any)) as { objects?: Obj[] },
    MAX_DOC_SCAN,
  );
  truncated ||= docScan.truncated;

  // 3. Local document filters.
  const amountField = params.amountType === "net" ? "sumNet" : "sumGross";
  const now = Date.now() / 1000;
  let candidates = docScan.objects.filter((d) => {
    if (partDocIds && !partDocIds.has(String(d.id))) return false;
    if (statuses && !statuses.includes(String(d.status))) return false;
    if (params.contactId && d.contact?.id && String(d.contact.id) !== String(params.contactId)) return false;
    if (customerText && !norm(t.party(d)).includes(customerText) && !norm(d.address).includes(customerText)) return false;
    if (freeText && !t.textFields.some((f) => norm(d[f]).includes(freeText))) return false;
    if (numberText && t.numberField && !norm(d[t.numberField]).includes(numberText)) return false;
    const amount = num(d[amountField]) ?? 0;
    if (params.minAmount !== undefined && amount < params.minAmount) return false;
    if (params.maxAmount !== undefined && amount > params.maxAmount) return false;
    if (params.invoiceType && !params.invoiceType.includes(String(d.invoiceType))) return false;
    if (params.onlyOverdue) {
      const due = dueDate(d);
      if (String(d.status) !== "200" || due === undefined || due >= now) return false;
    }
    if (kind === "order" && params.orderType && d.orderType && d.orderType !== params.orderType) return false;
    if (kind === "voucher" && params.creditDebit && d.creditDebit && d.creditDebit !== params.creditDebit) return false;
    return true;
  });

  // 4. Line-item filters (article text, or part ID where sevdesk cannot filter it).
  const positionsById = new Map<string, Obj[]>();
  const needPosFilter = !!(articleText || (params.partId && !t.posPartFilter));
  if (needPosFilter) {
    if (candidates.length > PER_DOC_THRESHOLD) {
      const res = await scan(
        async (lim, off) =>
          check(await client.GET(t.posPath as any, { params: { query: { limit: lim, offset: off } as any } } as any)) as { objects?: Obj[] },
        MAX_POSITION_SCAN,
      );
      truncated ||= res.truncated;
      const hits = new Set(res.objects.filter(posMatches).map((p) => String(p[t.posParent]?.id)));
      candidates = candidates.filter((d) => hits.has(String(d.id)));
    } else {
      const all = await mapLimit(candidates, CONCURRENCY, (d) => fetchPositions(client, kind, d.id));
      candidates.forEach((d, i) => positionsById.set(String(d.id), all[i]));
      candidates = candidates.filter((d) => positionsById.get(String(d.id))!.some(posMatches));
    }
  }

  // 5. Sort.
  const dir = params.sortOrder === "asc" ? 1 : -1;
  const sortBy = params.sortBy ?? "date";
  const key = (d: Obj): string | number =>
    sortBy === "amount" ? num(d[amountField]) ?? 0 : sortBy === "number" && t.numberField ? String(d[t.numberField] ?? "") : String(d[t.dateField] ?? "");
  candidates.sort((a, b) => {
    const ka = key(a), kb = key(b);
    const c = typeof ka === "number" ? ka - (kb as number) : ka.localeCompare(kb as string, "de", { numeric: true });
    return dir * (c || Number(a.id) - Number(b.id));
  });

  const matched = candidates.length;
  const totals: Obj = {
    sumNet: round2(candidates.reduce((s, d) => s + (num(d.sumNet) ?? 0), 0)),
    sumGross: round2(candidates.reduce((s, d) => s + (num(d.sumGross) ?? 0), 0)),
  };
  const page = candidates.slice(offset, offset + limit);

  // 6. Line items for the returned page.
  if (includePositions || positionFilter) {
    const missing = page.filter((d) => !positionsById.has(String(d.id)));
    const loaded = await mapLimit(missing, CONCURRENCY, (d) => fetchPositions(client, kind, d.id));
    missing.forEach((d, i) => positionsById.set(String(d.id), loaded[i]));
  }

  // Totals of the matching line items (quantity and value) when searching for an article.
  if (positionFilter && positionsById.size > 0 && candidates.every((d) => positionsById.has(String(d.id)))) {
    const lines = candidates.flatMap((d) => positionsById.get(String(d.id))!.filter(posMatches));
    totals.matchingPositions = {
      count: lines.length,
      quantity: round2(lines.reduce((s, p) => s + (num(p.quantity) ?? 0), 0)),
      sumNet: round2(lines.reduce((s, p) => s + (num(p.sumNetAccounting ?? p.sumNet) ?? (num(p.quantity) ?? 0) * (num(p.priceNet ?? p.price) ?? 0)), 0)),
    };
  }

  const summarizePos = kind === "voucher" ? summarizeVoucherPosition : summarizePosition;
  const results = page.map((d) => {
    const summary: Obj = t.summarize(d);
    if (includePositions) {
      summary.positions = (positionsById.get(String(d.id)) ?? []).map((p) => ({
        ...summarizePos(p),
        matches: positionFilter && posMatches(p) ? true : undefined,
      }));
    }
    return summary;
  });

  return {
    matched,
    returned: results.length,
    offset,
    nextOffset: offset + results.length < matched ? offset + results.length : undefined,
    truncated,
    note: truncated ? "Search hit the scan limit; narrow it down with a date range, status or customer." : undefined,
    totals,
    results,
  };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

const CATEGORY_IDS = { customer: 3, supplier: 4, partner: 28 } as const;

async function searchContacts(
  client: SevdeskClient,
  params: { query?: string; customerNumber?: string; category?: keyof typeof CATEGORY_IDS; organisationsOnly?: boolean; limit?: number; offset?: number },
) {
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  const q = params.query ? norm(params.query.trim()) : undefined;
  const res = await scan(
    async (lim, off) =>
      check(
        await client.GET("/Contact", {
          params: {
            query: {
              depth: 1,
              customerNumber: params.customerNumber,
              "category[id]": params.category ? CATEGORY_IDS[params.category] : undefined,
              "category[objectName]": params.category ? "Category" : undefined,
              limit: lim,
              offset: off,
            } as any,
          },
        }),
      ) as { objects?: Obj[] },
    MAX_DOC_SCAN,
  );
  const fields = ["name", "surename", "familyname", "customerNumber", "description", "vatNumber", "taxNumber"];
  const hits = res.objects.filter((c) => {
    if (params.category && c.category?.id && String(c.category.id) !== String(CATEGORY_IDS[params.category])) return false;
    if (params.organisationsOnly && !c.name) return false;
    if (q && !fields.some((f) => norm(c[f]).includes(q)) && !norm(contactName(c)).includes(q)) return false;
    return true;
  });
  hits.sort((a, b) => contactName(a).localeCompare(contactName(b), "de"));
  const page = hits.slice(offset, offset + limit);
  return {
    matched: hits.length,
    returned: page.length,
    offset,
    nextOffset: offset + page.length < hits.length ? offset + page.length : undefined,
    truncated: res.truncated,
    results: page.map((c) => ({
      id: c.id,
      name: contactName(c),
      customerNumber: c.customerNumber,
      category: c.category?.id,
      parentId: c.parent?.id,
      description: c.description || undefined,
      vatNumber: c.vatNumber || undefined,
      status: c.status,
    })),
  };
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const positionsTool = (kind: DocKind, label: string, idName: string) => ({
  description: `Get all positions (line items: article, quantity, price, tax, sums) of ${label}`,
  inputSchema: z.object({ [idName]: z.number().int().positive().describe(`The ID of the ${label.replace(/^an? /, "")}`) }),
  handler: async (client: SevdeskClient, params: Record<string, number>) => {
    const positions = await fetchPositions(client, kind, params[idName]);
    return { [idName]: params[idName], count: positions.length, positions: positions.map(summarizePosition) };
  },
});

export const documentSearchTools = {
  search_invoices: {
    description:
      "Search invoices by customer (contactId or name), article (partId or line-item text), number, free text, status(es), " +
      "date range, amount range, invoice type and overdue state. Returns matches with line items, totals and paging. " +
      "Status: 100=Draft, 200=Open, 1000=Paid. Use for questions like 'which invoices did customer X get', " +
      "'who was invoiced article Y and how many', 'open invoices above 500 EUR', 'overdue invoices'.",
    inputSchema: z.object({
      ...salesSearchShape,
      invoiceType: z
        .array(z.enum(["RE", "WKR", "SR", "MA", "TR", "AR", "ER"]))
        .min(1)
        .optional()
        .describe("Invoice types: RE=invoice, WKR=recurring, SR=cancellation, MA=dunning, TR=partial, AR=advance, ER=final"),
      onlyOverdue: z.boolean().optional().describe("Only open invoices whose due date (invoice date + payment term) has passed"),
    }),
    handler: (client: SevdeskClient, params: SearchParams) => searchDocuments(client, "invoice", params),
  },

  search_orders: {
    description:
      "Search orders (quotes 'Angebote', order confirmations 'Auftragsbestätigungen', delivery notes 'Lieferscheine') by customer, " +
      "article, number, free text, status, date and amount. Returns matches with line items and totals. " +
      "Status: 100=Draft, 200=Sent, 300=Rejected, 500=Accepted, 750=Partially invoiced, 1000=Invoiced.",
    inputSchema: z.object({
      ...salesSearchShape,
      orderType: z.enum(["AN", "AB", "LI"]).optional().describe("AN=quote (Angebot), AB=order confirmation (Auftrag), LI=delivery note (Lieferschein)"),
    }),
    handler: (client: SevdeskClient, params: SearchParams) => searchDocuments(client, "order", params),
  },

  search_credit_notes: {
    description:
      "Search credit notes (Gutschriften) by customer, article, number, free text, status, date and amount. " +
      "Returns matches with line items and totals. Status: 100=Draft, 200=Open/Delivered, 1000=Paid.",
    inputSchema: z.object(salesSearchShape),
    handler: (client: SevdeskClient, params: SearchParams) => searchDocuments(client, "creditNote", params),
  },

  search_vouchers: {
    description:
      "Search vouchers/receipts (Belege) by supplier (contactId or name), description text, booking-line comment (articleText), " +
      "status, date, amount and expense/revenue. Returns matches with booking lines and totals. Status: 50=Draft, 100=Unpaid, 1000=Paid.",
    inputSchema: z.object({
      ...baseSearchShape,
      creditDebit: z.enum(["C", "D"]).optional().describe("C = expense voucher, D = revenue voucher"),
    }),
    handler: (client: SevdeskClient, params: SearchParams) => searchDocuments(client, "voucher", params),
  },

  search_contacts: {
    description:
      "Search contacts by name / person name / customer number / description / VAT or tax number (partial, case-insensitive) " +
      "and category (customer, supplier, partner). Use it to find the contactId for the document searches.",
    inputSchema: z.object({
      query: z.string().min(2).max(200).optional().describe("Text to search in name, person name, customer number, description, VAT/tax number"),
      customerNumber: z.string().min(1).max(100).optional().describe("Exact customer number"),
      category: z.enum(["customer", "supplier", "partner"]).optional().describe("Contact category"),
      organisationsOnly: z.boolean().optional().describe("Only organisations (no persons)"),
      limit: z.number().int().min(1).max(200).optional().describe("Maximum number of contacts returned (default: 50)"),
      offset: z.number().int().min(0).optional().describe("Skip this many matches"),
    }),
    handler: (client: SevdeskClient, params: Parameters<typeof searchContacts>[1]) => searchContacts(client, params),
  },

  get_invoice_positions: positionsTool("invoice", "an invoice", "invoiceId"),
  get_order_positions: positionsTool("order", "an order (quote, order confirmation or delivery note)", "orderId"),
  get_credit_note_positions: positionsTool("creditNote", "a credit note", "creditNoteId"),
};
