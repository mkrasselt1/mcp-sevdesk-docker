import { z } from "zod";
import type { SevdeskClient } from "../client.js";
import { api, compact, dateOrTs, ref, type Obj } from "./helpers.js";

/**
 * Create and edit draft invoices, orders (quotes / order confirmations / delivery notes) and credit notes,
 * including their line items.
 *
 * sevdesk saves these documents through a "factory" endpoint that takes the document plus lists of
 * positions to save and to delete. Edits therefore read the current document, merge the changes and
 * save it again. Invoices and credit notes can only be edited as drafts (status 100); finalised
 * documents have to be reset to draft first (reset_*_to_draft), which sevdesk refuses once enshrined.
 */

type Kind = "invoice" | "order" | "creditNote";

interface KindConfig {
  objectName: string;
  label: string;
  getPath: string;
  idParam: string;
  savePath: string;
  posKey: string;
  posObjectName: string;
  posPath: string;
  dateField: string;
  numberField: string;
  /** Fields of the document accepted by the save factory (besides id/objectName/mapAll). */
  saveFields: string[];
  /** Status values in which the document may be edited. */
  editableStatus: string[];
}

const COMMON_FIELDS = [
  "contact", "contactPerson", "header", "headText", "footText", "address", "addressCountry", "status", "smallSettlement",
  "taxRate", "taxRule", "taxText", "taxType", "taxSet", "sendDate", "currency", "showNet", "sendType", "customerInternalNote",
];

const KINDS: Record<Kind, KindConfig> = {
  invoice: {
    objectName: "Invoice",
    label: "invoice",
    getPath: "/Invoice/{invoiceId}",
    idParam: "invoiceId",
    savePath: "/Invoice/Factory/saveInvoice",
    posKey: "invoicePos",
    posObjectName: "InvoicePos",
    posPath: "/InvoicePos",
    dateField: "invoiceDate",
    numberField: "invoiceNumber",
    saveFields: [...COMMON_FIELDS, "invoiceNumber", "invoiceDate", "timeToPay", "discount", "payDate", "deliveryDate", "deliveryDateUntil", "paymentMethod", "invoiceType", "origin", "propertyIsEInvoice"],
    editableStatus: ["100"],
  },
  order: {
    objectName: "Order",
    label: "order",
    getPath: "/Order/{orderId}",
    idParam: "orderId",
    savePath: "/Order/Factory/saveOrder",
    posKey: "orderPos",
    posObjectName: "OrderPos",
    posPath: "/OrderPos",
    dateField: "orderDate",
    numberField: "orderNumber",
    saveFields: [...COMMON_FIELDS, "orderNumber", "orderDate", "orderType", "version", "deliveryTerms", "paymentTerms", "origin"],
    editableStatus: ["100", "200", "300", "500"],
  },
  creditNote: {
    objectName: "CreditNote",
    label: "credit note",
    getPath: "/CreditNote/{creditNoteId}",
    idParam: "creditNoteId",
    savePath: "/CreditNote/Factory/saveCreditNote",
    posKey: "creditNotePos",
    posObjectName: "CreditNotePos",
    posPath: "/CreditNotePos",
    dateField: "creditNoteDate",
    numberField: "creditNoteNumber",
    saveFields: [...COMMON_FIELDS, "creditNoteNumber", "creditNoteDate", "deliveryDate", "deliveryDateUntil", "bookingCategory"],
    editableStatus: ["100"],
  },
};

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

const positionSchema = z
  .object({
    partId: z.number().int().positive().optional().describe("Article from the inventory; name, price, tax rate and unit are taken from it unless given"),
    name: z.string().min(1).max(500).optional().describe("Position name (required without partId)"),
    text: z.string().max(5000).optional().describe("Additional description of the position"),
    quantity: z.number().min(-1e9).max(1e9).optional().describe("Quantity (default 1)"),
    price: z.number().min(-1e9).max(1e9).optional().describe("Unit price, net (or gross if the document has showNet=false)"),
    taxRate: z.number().min(0).max(100).optional().describe("Tax rate in percent (default 19)"),
    unitId: z.number().int().positive().optional().describe("Unit ID (1 = Stück/piece, default)"),
    discount: z.number().min(0).max(100).optional().describe("Discount in percent"),
    positionNumber: z.number().int().min(0).optional().describe("Sort position"),
    optional: z.boolean().optional().describe("Optional position (orders/credit notes only)"),
  })
  .refine((p) => p.partId || p.name, { message: "Each position needs a name or a partId" });

type PositionInput = z.infer<typeof positionSchema>;

const positionUpdateSchema = z.object({
  name: z.string().min(1).max(500).optional(),
  text: z.string().max(5000).optional(),
  quantity: z.number().min(-1e9).max(1e9).optional(),
  price: z.number().min(-1e9).max(1e9).optional().describe("Unit price, net (or gross if the document has showNet=false)"),
  taxRate: z.number().min(0).max(100).optional(),
  unitId: z.number().int().positive().optional(),
  discount: z.number().min(0).max(100).optional(),
  positionNumber: z.number().int().min(0).optional(),
  optional: z.boolean().optional(),
  partId: z.number().int().positive().optional(),
});

async function buildPosition(client: SevdeskClient, cfg: KindConfig, p: PositionInput, index: number): Promise<Obj> {
  let part: Obj | undefined;
  if (p.partId && (p.name === undefined || p.price === undefined || p.taxRate === undefined)) {
    part = (await api(client, "GET", "/Part/{partId}", { path: { partId: p.partId } }))?.objects?.[0];
    if (!part) throw new Error(`Part ${p.partId} not found`);
  }
  const pos: Obj = {
    objectName: cfg.posObjectName,
    mapAll: true,
    part: ref(p.partId, "Part"),
    name: p.name ?? part?.name,
    text: p.text ?? (part?.text || undefined),
    quantity: p.quantity ?? 1,
    price: p.price ?? (part ? Number(part.priceNet ?? part.price ?? 0) : undefined),
    taxRate: p.taxRate ?? (part?.taxRate !== undefined && part?.taxRate !== null ? Number(part.taxRate) : 19),
    unity: ref(p.unitId ?? part?.unity?.id ?? 1, "Unity"),
    discount: p.discount,
    positionNumber: p.positionNumber ?? index,
    optional: p.optional,
  };
  if (pos.price === undefined) throw new Error(`Position "${pos.name}" needs a price`);
  return compact(pos);
}

async function getPositions(client: SevdeskClient, cfg: KindConfig, docId: number): Promise<Obj[]> {
  const parent = cfg.objectName.charAt(0).toLowerCase() + cfg.objectName.slice(1);
  const data = await api(client, "GET", cfg.posPath, {
    query: { [`${parent}[id]`]: docId, [`${parent}[objectName]`]: cfg.objectName, limit: 1000 },
  });
  return data?.objects ?? [];
}

/** Turns a position read from the API back into a save payload, applying changes. */
function positionPayload(cfg: KindConfig, existing: Obj, changes: z.infer<typeof positionUpdateSchema>): Obj {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v));
  return compact({
    id: Number(existing.id),
    objectName: cfg.posObjectName,
    mapAll: true,
    part: changes.partId ? ref(changes.partId, "Part") : existing.part?.id ? ref(existing.part.id, "Part") : undefined,
    name: changes.name ?? existing.name,
    text: changes.text ?? existing.text ?? undefined,
    quantity: changes.quantity ?? n(existing.quantity),
    price: changes.price ?? n(existing.price ?? existing.priceNet),
    taxRate: changes.taxRate ?? n(existing.taxRate),
    unity: ref(changes.unitId ?? existing.unity?.id ?? 1, "Unity"),
    discount: changes.discount ?? n(existing.discount),
    positionNumber: changes.positionNumber ?? n(existing.positionNumber),
    optional: changes.optional ?? (existing.optional === undefined || existing.optional === null ? undefined : Boolean(Number(existing.optional))),
  });
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

async function getDocument(client: SevdeskClient, cfg: KindConfig, docId: number): Promise<Obj> {
  const doc = (await api(client, "GET", cfg.getPath, { path: { [cfg.idParam]: docId } }))?.objects?.[0];
  if (!doc) throw new Error(`${cfg.objectName} ${docId} not found`);
  return doc;
}

function assertEditable(cfg: KindConfig, doc: Obj) {
  if (doc.enshrined) throw new Error(`${cfg.objectName} ${doc.id} is enshrined (festgeschrieben) and cannot be changed`);
  if (!cfg.editableStatus.includes(String(doc.status))) {
    throw new Error(
      `${cfg.objectName} ${doc.id} has status ${doc.status}; only status ${cfg.editableStatus.join("/")} can be edited` +
        (cfg.editableStatus.length === 1 ? ` (reset it to draft first)` : ""),
    );
  }
}

/** Normalises a document read from the API into a save payload (nested references with numeric IDs). */
function documentPayload(cfg: KindConfig, doc: Obj, changes: Obj = {}): Obj {
  const out: Obj = { id: Number(doc.id), objectName: cfg.objectName, mapAll: true };
  for (const f of cfg.saveFields) {
    const v = f in changes ? changes[f] : doc[f];
    if (v === undefined || v === null) continue;
    out[f] = v && typeof v === "object" && "objectName" in v ? { id: Number(v.id), objectName: v.objectName } : v;
  }
  return out;
}

/** The sevdesk user acting as contact person: given, from env, or copied from an existing document. */
async function resolveContactPerson(client: SevdeskClient, explicit?: number): Promise<number> {
  if (explicit) return explicit;
  if (process.env.SEVDESK_CONTACT_PERSON_ID) return Number(process.env.SEVDESK_CONTACT_PERSON_ID);
  for (const path of ["/Invoice", "/Order", "/CreditNote"]) {
    const doc = (await api(client, "GET", path, { query: { limit: 1 } }))?.objects?.[0];
    if (doc?.contactPerson?.id) return Number(doc.contactPerson.id);
  }
  throw new Error("No contact person (sevdesk user) found: pass contactPersonId or set SEVDESK_CONTACT_PERSON_ID");
}

const today = () => new Date().toISOString().slice(0, 10);

const headerShape = {
  header: z.string().max(500).optional().describe("Document title, e.g. 'Rechnung RE-1001'"),
  headText: z.string().max(20000).optional().describe("Text above the positions (HTML allowed)"),
  footText: z.string().max(20000).optional().describe("Text below the positions (HTML allowed)"),
  address: z.string().max(2000).optional().describe("Complete recipient address, lines separated by \\n"),
  customerInternalNote: z.string().max(5000).optional().describe("Reference / internal note, e.g. customer order number"),
};

const createShape = {
  contactId: z.number().int().positive().describe("Customer (contact ID)"),
  date: dateOrTs.optional().describe("Document date (default: today)"),
  number: z.string().max(100).optional().describe("Document number (default: next number from sevdesk)"),
  ...headerShape,
  positions: z.array(positionSchema).max(500).optional().describe("Line items"),
  contactPersonId: z.number().int().positive().optional().describe("sevdesk user as contact person (default: SEVDESK_CONTACT_PERSON_ID or the one of an existing document)"),
  taxRuleId: z.number().int().positive().optional().describe("Tax rule (default 1 = umsatzsteuerpflichtige Umsätze; 2 = steuerfreie Umsätze §4, 3 = innergemeinschaftliche Lieferung, 4 = steuerfrei §13b, 5 = Kleinunternehmer, 11 = Reverse Charge, ...)"),
  taxText: z.string().max(500).optional().describe("Text for the tax rule (default 'Umsatzsteuer ausweisen')"),
  currency: z.string().length(3).optional().describe("ISO currency (default EUR)"),
  showNet: z.boolean().optional().describe("Prices are net (default true)"),
  countryId: z.number().int().positive().optional().describe("StaticCountry ID of the address (default 1 = Germany)"),
};

const updateShape = {
  date: dateOrTs.optional().describe("Document date"),
  number: z.string().max(100).optional().describe("Document number"),
  contactId: z.number().int().positive().optional().describe("Customer (contact ID)"),
  ...headerShape,
  taxRuleId: z.number().int().positive().optional(),
  taxText: z.string().max(500).optional(),
  currency: z.string().length(3).optional(),
  showNet: z.boolean().optional(),
};

function commonChanges(cfg: KindConfig, p: Obj): Obj {
  return compact({
    [cfg.dateField]: p.date,
    [cfg.numberField]: p.number,
    contact: ref(p.contactId, "Contact"),
    header: p.header,
    headText: p.headText,
    footText: p.footText,
    address: p.address,
    customerInternalNote: p.customerInternalNote,
    taxRule: ref(p.taxRuleId, "TaxRule"),
    taxText: p.taxText,
    currency: p.currency,
    showNet: p.showNet,
  });
}

async function save(client: SevdeskClient, cfg: KindConfig, doc: Obj, posSave?: Obj[], posDelete?: Obj[]) {
  const body: Obj = { [cfg.objectName.charAt(0).toLowerCase() + cfg.objectName.slice(1)]: doc };
  body[`${cfg.posKey}Save`] = posSave && posSave.length ? posSave : null;
  body[`${cfg.posKey}Delete`] = posDelete && posDelete.length ? posDelete : null;
  return api(client, "POST", cfg.savePath, { body });
}

async function createDocument(client: SevdeskClient, kind: Kind, p: Obj, extra: Obj) {
  const cfg = KINDS[kind];
  const contactPerson = await resolveContactPerson(client, p.contactPersonId);
  const doc: Obj = compact({
    objectName: cfg.objectName,
    mapAll: true,
    status: 100,
    contactPerson: ref(contactPerson, "SevUser"),
    addressCountry: ref(p.countryId ?? 1, "StaticCountry"),
    taxRule: ref(p.taxRuleId ?? 1, "TaxRule"),
    taxType: "default",
    taxRate: 0,
    taxText: p.taxText ?? "Umsatzsteuer ausweisen",
    currency: p.currency ?? "EUR",
    showNet: p.showNet ?? true,
    ...commonChanges(cfg, p),
    [cfg.dateField]: p.date ?? today(),
    ...extra,
  });
  const positions = await Promise.all((p.positions ?? []).map((x: PositionInput, i: number) => buildPosition(client, cfg, x, i + 1)));
  return save(client, cfg, doc, positions);
}

async function updateDocument(client: SevdeskClient, kind: Kind, docId: number, changes: Obj) {
  const cfg = KINDS[kind];
  const doc = await getDocument(client, cfg, docId);
  assertEditable(cfg, doc);
  return save(client, cfg, documentPayload(cfg, doc, changes));
}

async function addPositions(client: SevdeskClient, kind: Kind, docId: number, positions: PositionInput[]) {
  const cfg = KINDS[kind];
  const doc = await getDocument(client, cfg, docId);
  assertEditable(cfg, doc);
  const existing = await getPositions(client, cfg, docId);
  const start = existing.reduce((m, x) => Math.max(m, Number(x.positionNumber ?? 0)), 0);
  const built = await Promise.all(positions.map((x, i) => buildPosition(client, cfg, x, start + i + 1)));
  return save(client, cfg, documentPayload(cfg, doc), built);
}

async function updatePosition(client: SevdeskClient, kind: Kind, docId: number, positionId: number, changes: z.infer<typeof positionUpdateSchema>) {
  const cfg = KINDS[kind];
  const doc = await getDocument(client, cfg, docId);
  assertEditable(cfg, doc);
  const existing = (await getPositions(client, cfg, docId)).find((x) => String(x.id) === String(positionId));
  if (!existing) throw new Error(`Position ${positionId} does not belong to ${cfg.objectName} ${docId}`);
  if (kind === "order") {
    const body = positionPayload(cfg, existing, changes);
    delete body.id;
    delete body.mapAll;
    delete body.objectName;
    return api(client, "PUT", "/OrderPos/{orderPosId}", { path: { orderPosId: positionId }, body });
  }
  return save(client, cfg, documentPayload(cfg, doc), [positionPayload(cfg, existing, changes)]);
}

async function removePositions(client: SevdeskClient, kind: Kind, docId: number, positionIds: number[]) {
  const cfg = KINDS[kind];
  const doc = await getDocument(client, cfg, docId);
  assertEditable(cfg, doc);
  const existing = new Set((await getPositions(client, cfg, docId)).map((x) => String(x.id)));
  const foreign = positionIds.filter((x) => !existing.has(String(x)));
  if (foreign.length) throw new Error(`Positions ${foreign.join(", ")} do not belong to ${cfg.objectName} ${docId}`);
  if (kind === "order") {
    for (const posId of positionIds) await api(client, "DELETE", "/OrderPos/{orderPosId}", { path: { orderPosId: posId } });
    return { deleted: positionIds };
  }
  return save(client, cfg, documentPayload(cfg, doc), [], positionIds.map((x) => ({ id: x, objectName: cfg.posObjectName })));
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

type ToolDef = { description: string; inputSchema: z.ZodObject<any>; handler: (client: SevdeskClient, p: any) => Promise<unknown> };
type PositionToolNames<P extends string> = `add_${P}_positions` | `update_${P}_position` | `remove_${P}_positions`;

function positionTools<P extends string>(kind: Kind, prefix: P): Record<PositionToolNames<P>, ToolDef> {
  const cfg = KINDS[kind];
  const idKey = cfg.idParam;
  const docId = z.number().int().positive().describe(`The ID of the ${cfg.label} (must be editable${cfg.editableStatus.length === 1 ? ", i.e. a draft" : ""})`);
  return {
    [`add_${prefix}_positions`]: {
      description: `Add line items to a ${cfg.label}. Positions with a partId take name, price, tax rate and unit from the article unless given.`,
      inputSchema: z.object({ [idKey]: docId, positions: z.array(positionSchema).min(1).max(500) }),
      handler: (client: SevdeskClient, p: Obj) => addPositions(client, kind, p[idKey], p.positions),
    },
    [`update_${prefix}_position`]: {
      description: `Change one line item of a ${cfg.label} (only the given fields change)`,
      inputSchema: positionUpdateSchema.extend({ [idKey]: docId, positionId: z.number().int().positive().describe("The ID of the position") }),
      handler: (client: SevdeskClient, p: Obj) => {
        const { [idKey]: d, positionId, ...changes } = p;
        return updatePosition(client, kind, d, positionId, changes);
      },
    },
    [`remove_${prefix}_positions`]: {
      description: `Remove line items from a ${cfg.label}`,
      inputSchema: z.object({ [idKey]: docId, positionIds: z.array(z.number().int().positive()).min(1).max(500).describe("IDs of the positions to remove") }),
      handler: (client: SevdeskClient, p: Obj) => removePositions(client, kind, p[idKey], p.positionIds),
    },
  } as Record<PositionToolNames<P>, ToolDef>;
}

export const salesDocumentTools = {
  create_invoice: {
    description:
      "Create a draft invoice (status 100) for a customer, optionally with line items. The draft can be edited with " +
      "update_invoice / add_invoice_positions and finalised with mark_invoice_as_sent or send_invoice_by_email.",
    inputSchema: z.object({
      ...createShape,
      invoiceType: z.enum(["RE", "AR", "TR", "ER", "WKR"]).optional().describe("RE=invoice (default), AR=advance, TR=partial, ER=final, WKR=recurring"),
      timeToPay: z.number().int().min(0).max(3650).optional().describe("Payment term in days"),
      deliveryDate: dateOrTs.optional().describe("Delivery / service date (default: invoice date)"),
      deliveryDateUntil: dateOrTs.optional().describe("End of the service period"),
      discount: z.number().min(0).max(100).optional().describe("Cash discount (Skonto) in percent"),
    }),
    handler: (client: SevdeskClient, p: Obj) =>
      createDocument(client, "invoice", p, compact({
        invoiceType: p.invoiceType ?? "RE",
        timeToPay: p.timeToPay,
        deliveryDate: p.deliveryDate ?? p.date ?? today(),
        deliveryDateUntil: p.deliveryDateUntil,
        discount: p.discount ?? 0,
      })),
  },

  update_invoice: {
    description: "Change header data of a draft invoice (date, customer, texts, address, payment term, ...). Only the given fields change.",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the draft invoice"),
      ...updateShape,
      timeToPay: z.number().int().min(0).max(3650).optional(),
      deliveryDate: dateOrTs.optional(),
      deliveryDateUntil: dateOrTs.optional(),
      discount: z.number().min(0).max(100).optional(),
      invoiceType: z.enum(["RE", "AR", "TR", "ER", "WKR"]).optional(),
    }),
    handler: (client: SevdeskClient, p: Obj) =>
      updateDocument(client, "invoice", p.invoiceId, {
        ...commonChanges(KINDS.invoice, p),
        ...compact({ timeToPay: p.timeToPay, deliveryDate: p.deliveryDate, deliveryDateUntil: p.deliveryDateUntil, discount: p.discount, invoiceType: p.invoiceType }),
      }),
  },

  ...positionTools("invoice", "invoice"),

  create_order: {
    description: "Create a draft quote (Angebot), order confirmation (Auftragsbestätigung) or delivery note (Lieferschein), optionally with line items.",
    inputSchema: z.object({
      ...createShape,
      orderType: z.enum(["AN", "AB", "LI"]).optional().describe("AN=quote (default), AB=order confirmation, LI=delivery note"),
      paymentTerms: z.number().int().min(0).optional().describe("Payment terms ID"),
      deliveryTerms: z.number().int().min(0).optional().describe("Delivery terms ID"),
    }),
    handler: (client: SevdeskClient, p: Obj) =>
      createDocument(client, "order", p, compact({ orderType: p.orderType ?? "AN", version: 0, paymentTerms: p.paymentTerms, deliveryTerms: p.deliveryTerms })),
  },

  update_order: {
    description: "Change header data of a quote/order/delivery note (not yet invoiced). Only the given fields change.",
    inputSchema: z.object({
      orderId: z.number().int().positive().describe("The ID of the order"),
      ...updateShape,
      orderType: z.enum(["AN", "AB", "LI"]).optional(),
      status: z.enum(["100", "200", "300", "500"]).optional().describe("100=Draft, 200=Sent, 300=Rejected, 500=Accepted"),
      paymentTerms: z.number().int().min(0).optional(),
      deliveryTerms: z.number().int().min(0).optional(),
    }),
    handler: async (client: SevdeskClient, p: Obj) => {
      const cfg = KINDS.order;
      assertEditable(cfg, await getDocument(client, cfg, p.orderId));
      const body = compact({
        ...commonChanges(cfg, p),
        orderType: p.orderType,
        status: p.status ? Number(p.status) : undefined,
        paymentTerms: p.paymentTerms,
        deliveryTerms: p.deliveryTerms,
      });
      return api(client, "PUT", "/Order/{orderId}", { path: { orderId: p.orderId }, body });
    },
  },

  ...positionTools("order", "order"),

  create_credit_note: {
    description: "Create a draft credit note (Gutschrift) for a contact, optionally with line items. To credit an invoice use create_credit_note_from_invoice.",
    inputSchema: z.object({
      ...createShape,
      bookingCategory: z
        .enum(["PROVISION", "ROYALTY_ASSIGNED", "ROYALTY_UNASSIGNED", "UNDERACHIEVEMENT"])
        .describe("PROVISION=commission, ROYALTY_ASSIGNED/UNASSIGNED=royalties, UNDERACHIEVEMENT=reduction of a service (needs refSrcInvoiceId)"),
      refSrcInvoiceId: z.number().int().positive().optional().describe("Invoice the credit note refers to (for UNDERACHIEVEMENT)"),
      deliveryDate: dateOrTs.optional(),
    }),
    handler: (client: SevdeskClient, p: Obj) =>
      createDocument(client, "creditNote", p, compact({
        bookingCategory: p.bookingCategory,
        refSrcInvoice: ref(p.refSrcInvoiceId, "Invoice"),
        deliveryDate: p.deliveryDate,
      })),
  },

  update_credit_note: {
    description: "Change header data of a draft credit note. Only the given fields change.",
    inputSchema: z.object({
      creditNoteId: z.number().int().positive().describe("The ID of the draft credit note"),
      ...updateShape,
      deliveryDate: dateOrTs.optional(),
    }),
    handler: async (client: SevdeskClient, p: Obj) => {
      const cfg = KINDS.creditNote;
      assertEditable(cfg, await getDocument(client, cfg, p.creditNoteId));
      const body = compact({ ...commonChanges(cfg, p), deliveryDate: p.deliveryDate });
      return api(client, "PUT", "/CreditNote/{creditNoteId}", { path: { creditNoteId: p.creditNoteId }, body });
    },
  },

  ...positionTools("creditNote", "credit_note"),
};
