import { z } from "zod";
import type { SevdeskClient } from "../client.js";
import { api, bookingType, dateOrTs, emailBody, emailShape, endpointTool, id, ref, sendType, templateKey, type EmailParams } from "./helpers.js";

/** Status changes, conversions, sending and lookups for invoices, orders and credit notes. */

const listShape = {
  contactId: z.number().int().positive().optional().describe("Only documents of this contact"),
  startDate: z.string().regex(/^\d{9,11}$/).optional().describe("From date (Unix timestamp)"),
  endDate: z.string().regex(/^\d{9,11}$/).optional().describe("Until date (Unix timestamp)"),
  limit: z.number().int().min(1).max(1000).optional().describe("Limit the number of results"),
  offset: z.number().int().min(0).optional().describe("Skip a number of results"),
};

const listQuery = (p: { contactId?: number; startDate?: string; endDate?: string; limit?: number; offset?: number }) => ({
  "contact[id]": p.contactId,
  "contact[objectName]": p.contactId ? "Contact" : undefined,
  startDate: p.startDate ? Number(p.startDate) : undefined,
  endDate: p.endDate ? Number(p.endDate) : undefined,
  limit: p.limit,
  offset: p.offset,
});

const paramChange = { key: templateKey, value: z.string().min(1).max(200).describe("New value, e.g. language code 'de_DE'/'en_US' or template/letterpaper ID") };

export const documentActionTools = {
  // ---------------------------------------------------------------- invoices
  create_invoice_from_order: endpointTool({
    description: "Create a draft invoice from an order/quote. Optionally only a part of it (advance or partial invoice).",
    inputSchema: z.object({
      orderId: id("order"),
      type: z.enum(["percentage", "net", "gross"]).optional().describe("How 'amount' is meant (for partial invoices)"),
      amount: z.number().min(0).max(1e9).optional().describe("Percentage or amount to invoice"),
      partialType: z.enum(["RE", "TR", "AR"]).optional().describe("RE=normal invoice, TR=partial invoice, AR=advance invoice"),
    }),
    method: "POST",
    path: "/Invoice/Factory/createInvoiceFromOrder",
    build: (p) => ({ body: { order: ref(p.orderId, "Order"), type: p.type, amount: p.amount, partialType: p.partialType } }),
  }),

  create_invoice_reminder: endpointTool({
    description: "Create a dunning letter (Mahnung) for an open invoice",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "POST",
    path: "/Invoice/Factory/createInvoiceReminder",
    build: (p) => ({
      query: { "invoice[id]": p.invoiceId, "invoice[objectName]": "Invoice" },
      body: { invoice: ref(p.invoiceId, "Invoice") },
    }),
  }),

  reset_invoice_to_draft: endpointTool({
    description: "Reset an open invoice back to draft so it can be edited (not possible once enshrined)",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "PUT",
    path: "/Invoice/{invoiceId}/resetToDraft",
    build: (p) => ({ path: { invoiceId: p.invoiceId } }),
  }),

  reset_invoice_to_open: endpointTool({
    description: "Reset a paid invoice back to open (removes the payment status; not possible once enshrined)",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "PUT",
    path: "/Invoice/{invoiceId}/resetToOpen",
    build: (p) => ({ path: { invoiceId: p.invoiceId } }),
  }),

  enshrine_invoice: endpointTool({
    description: "Enshrine (festschreiben) an invoice. IRREVERSIBLE: the invoice can never be changed or reset afterwards.",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "PUT",
    path: "/Invoice/{invoiceId}/enshrine",
    build: (p) => ({ path: { invoiceId: p.invoiceId } }),
  }),

  render_invoice: endpointTool({
    description: "Render (re-generate) the PDF document of an invoice",
    inputSchema: z.object({ invoiceId: id("invoice"), forceReload: z.boolean().optional().describe("Re-render even if a PDF exists") }),
    method: "POST",
    path: "/Invoice/{invoiceId}/render",
    build: (p) => ({ path: { invoiceId: p.invoiceId }, body: { forceReload: p.forceReload ?? false } }),
  }),

  change_invoice_parameter: endpointTool({
    description: "Change language, template, letterpaper or PayPal setting of an invoice document",
    inputSchema: z.object({ invoiceId: id("invoice"), ...paramChange }),
    method: "PUT",
    path: "/Invoice/{invoiceId}/changeParameter",
    build: (p) => ({ path: { invoiceId: p.invoiceId }, body: { key: p.key, value: p.value } }),
  }),

  get_invoice_is_partially_paid: endpointTool({
    description: "Check whether an invoice is already partially paid",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "GET",
    path: "/Invoice/{invoiceId}/getIsPartiallyPaid",
    build: (p) => ({ path: { invoiceId: p.invoiceId } }),
  }),

  get_invoice_xml: endpointTool({
    description: "Get the XML (XRechnung/ZUGFeRD) of an e-invoice",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "GET",
    path: "/Invoice/{invoiceId}/getXml",
    build: (p) => ({ path: { invoiceId: p.invoiceId } }),
  }),

  // ------------------------------------------------------------------ orders
  list_orders: endpointTool({
    description: "List orders (quotes, order confirmations, delivery notes). For filtering by text/article use search_orders.",
    inputSchema: z.object({
      status: z.enum(["100", "200", "300", "500", "750", "1000"]).optional().describe("100=Draft, 200=Sent, 300=Rejected, 500=Accepted, 750=Partially invoiced, 1000=Invoiced"),
      orderNumber: z.string().max(100).optional().describe("Exact order number"),
      ...listShape,
    }),
    method: "GET",
    path: "/Order",
    build: (p) => ({ query: { ...listQuery(p), status: p.status ? Number(p.status) : undefined, orderNumber: p.orderNumber } }),
  }),

  get_order: endpointTool({
    description: "Get a quote/order/delivery note by ID",
    inputSchema: z.object({ orderId: id("order") }),
    method: "GET",
    path: "/Order/{orderId}",
    build: (p) => ({ path: { orderId: p.orderId } }),
  }),

  delete_order: endpointTool({
    description: "Delete a quote/order/delivery note permanently",
    inputSchema: z.object({ orderId: id("order") }),
    method: "DELETE",
    path: "/Order/{orderId}",
    build: (p) => ({ path: { orderId: p.orderId } }),
  }),

  get_order_pdf: endpointTool({
    description: "Get the PDF of a quote/order/delivery note as base64. Never marks it as sent.",
    inputSchema: z.object({ orderId: id("order"), download: z.boolean().optional() }),
    method: "GET",
    path: "/Order/{orderId}/getPdf",
    build: (p) => ({ path: { orderId: p.orderId }, query: { download: p.download, preventSendBy: true } }),
  }),

  send_order_by_email: {
    description: "Send a quote/order/delivery note via email",
    inputSchema: z.object({ orderId: id("order"), ...emailShape }),
    handler: async (client: SevdeskClient, p: EmailParams & { orderId: number }) =>
      api(client, "POST", "/Order/{orderId}/sendViaEmail", { path: { orderId: p.orderId }, body: emailBody(p) }),
  },

  mark_order_as_sent: endpointTool({
    description: "Mark a quote/order/delivery note as sent (status 200 unless sendDraft=true)",
    inputSchema: z.object({ orderId: id("order"), sendType, sendDraft: z.boolean().optional().describe("true = keep the status (default false)") }),
    method: "PUT",
    path: "/Order/{orderId}/sendBy",
    build: (p) => ({ path: { orderId: p.orderId }, body: { sendType: p.sendType, sendDraft: p.sendDraft ?? false } }),
  }),

  change_order_parameter: endpointTool({
    description: "Change language, template, letterpaper or PayPal setting of an order document",
    inputSchema: z.object({ orderId: id("order"), ...paramChange }),
    method: "PUT",
    path: "/Order/{orderId}/changeParameter",
    build: (p) => ({ path: { orderId: p.orderId }, body: { key: p.key, value: p.value } }),
  }),

  get_order_discounts: endpointTool({
    description: "Get the discounts/surcharges of an order",
    inputSchema: z.object({ orderId: id("order") }),
    method: "GET",
    path: "/Order/{orderId}/getDiscounts",
    build: (p) => ({ path: { orderId: p.orderId } }),
  }),

  get_order_related_objects: endpointTool({
    description: "Get documents related to an order (e.g. invoices, delivery notes created from a quote)",
    inputSchema: z.object({ orderId: id("order"), includeItself: z.boolean().optional(), sortByType: z.boolean().optional() }),
    method: "GET",
    path: "/Order/{orderId}/getRelatedObjects",
    build: (p) => ({ path: { orderId: p.orderId }, query: { includeItself: p.includeItself, sortByType: p.sortByType } }),
  }),

  create_packing_list_from_order: endpointTool({
    description: "Create a delivery note (Lieferschein) from a quote/order",
    inputSchema: z.object({ orderId: id("order") }),
    method: "POST",
    path: "/Order/Factory/createPackingListFromOrder",
    build: (p) => ({ query: { "order[id]": p.orderId, "order[objectName]": "Order" }, body: ref(p.orderId, "Order") }),
  }),

  create_contract_note_from_order: endpointTool({
    description: "Create an order confirmation (Auftragsbestätigung) from a quote",
    inputSchema: z.object({ orderId: id("order") }),
    method: "POST",
    path: "/Order/Factory/createContractNoteFromOrder",
    build: (p) => ({ query: { "order[id]": p.orderId, "order[objectName]": "Order" }, body: ref(p.orderId, "Order") }),
  }),

  get_order_position: endpointTool({
    description: "Get a single order position by ID",
    inputSchema: z.object({ orderPosId: id("order position") }),
    method: "GET",
    path: "/OrderPos/{orderPosId}",
    build: (p) => ({ path: { orderPosId: p.orderPosId } }),
  }),

  // ------------------------------------------------------------ credit notes
  list_credit_notes: endpointTool({
    description: "List credit notes (Gutschriften). For filtering by text/article use search_credit_notes.",
    inputSchema: z.object({
      status: z.enum(["100", "200", "300", "500", "750", "1000"]).optional().describe("100=Draft, 200=Open, 1000=Paid"),
      creditNoteNumber: z.string().max(100).optional().describe("Exact credit note number"),
      ...listShape,
    }),
    method: "GET",
    path: "/CreditNote",
    build: (p) => ({ query: { ...listQuery(p), status: p.status ? Number(p.status) : undefined, creditNoteNumber: p.creditNoteNumber } }),
  }),

  get_credit_note: endpointTool({
    description: "Get a credit note by ID",
    inputSchema: z.object({ creditNoteId: id("credit note") }),
    method: "GET",
    path: "/CreditNote/{creditNoteId}",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId } }),
  }),

  delete_credit_note: endpointTool({
    description: "Delete a (draft) credit note permanently",
    inputSchema: z.object({ creditNoteId: id("credit note") }),
    method: "DELETE",
    path: "/CreditNote/{creditNoteId}",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId } }),
  }),

  create_credit_note_from_invoice: endpointTool({
    description: "Create a draft credit note from an invoice",
    inputSchema: z.object({ invoiceId: id("invoice") }),
    method: "POST",
    path: "/CreditNote/Factory/createFromInvoice",
    build: (p) => ({ body: { invoice: ref(p.invoiceId, "Invoice") } }),
  }),

  create_credit_note_from_voucher: endpointTool({
    description: "Create a draft credit note from a voucher",
    inputSchema: z.object({ voucherId: id("voucher") }),
    method: "POST",
    path: "/CreditNote/Factory/createFromVoucher",
    build: (p) => ({ body: { voucher: ref(p.voucherId, "Voucher") } }),
  }),

  get_credit_note_pdf: endpointTool({
    description: "Get the PDF of a credit note as base64. Never marks it as sent.",
    inputSchema: z.object({ creditNoteId: id("credit note"), download: z.boolean().optional() }),
    method: "GET",
    path: "/CreditNote/{creditNoteId}/getPdf",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId }, query: { download: p.download, preventSendBy: true } }),
  }),

  send_credit_note_by_email: {
    description: "Send a credit note via email",
    inputSchema: z.object({ creditNoteId: id("credit note"), ...emailShape }),
    handler: async (client: SevdeskClient, p: EmailParams & { creditNoteId: number }) =>
      api(client, "POST", "/CreditNote/{creditNoteId}/sendViaEmail", { path: { creditNoteId: p.creditNoteId }, body: emailBody(p) }),
  },

  mark_credit_note_as_sent: endpointTool({
    description: "Mark a credit note as sent. Unless sendDraft=true this finalises it.",
    inputSchema: z.object({ creditNoteId: id("credit note"), sendType, sendDraft: z.boolean().optional() }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/sendBy",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId }, body: { sendType: p.sendType, sendDraft: p.sendDraft ?? false } }),
  }),

  send_credit_note_by_print: endpointTool({
    description: "Render a credit note for printing/download and mark it as sent with the given send type",
    inputSchema: z.object({ creditNoteId: id("credit note"), sendType }),
    method: "GET",
    path: "/CreditNote/{creditNoteId}/sendByWithRender",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId }, query: { sendType: p.sendType } }),
  }),

  book_credit_note: endpointTool({
    description: "Book a payment on a credit note (mark it as paid out)",
    inputSchema: z.object({
      creditNoteId: id("credit note"),
      amount: z.number().positive().max(1e9).describe("Paid amount as a positive number"),
      date: dateOrTs.describe("Booking date"),
      type: bookingType,
      checkAccountId: id("check account"),
      checkAccountTransactionId: z.number().int().positive().optional().describe("Existing transaction to link"),
      createFeed: z.boolean().optional(),
    }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/bookAmount",
    build: (p) => ({
      path: { creditNoteId: p.creditNoteId },
      body: {
        amount: p.amount,
        date: p.date,
        type: p.type,
        checkAccount: ref(p.checkAccountId, "CheckAccount"),
        checkAccountTransaction: ref(p.checkAccountTransactionId, "CheckAccountTransaction"),
        createFeed: p.createFeed,
      },
    }),
  }),

  change_credit_note_parameter: endpointTool({
    description: "Change language, template, letterpaper or PayPal setting of a credit note document",
    inputSchema: z.object({ creditNoteId: id("credit note"), ...paramChange }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/changeParameter",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId }, body: { key: p.key, value: p.value } }),
  }),

  reset_credit_note_to_draft: endpointTool({
    description: "Reset a credit note back to draft (not possible once enshrined)",
    inputSchema: z.object({ creditNoteId: id("credit note") }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/resetToDraft",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId } }),
  }),

  reset_credit_note_to_open: endpointTool({
    description: "Reset a paid credit note back to open (not possible once enshrined)",
    inputSchema: z.object({ creditNoteId: id("credit note") }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/resetToOpen",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId } }),
  }),

  enshrine_credit_note: endpointTool({
    description: "Enshrine (festschreiben) a credit note. IRREVERSIBLE.",
    inputSchema: z.object({ creditNoteId: id("credit note") }),
    method: "PUT",
    path: "/CreditNote/{creditNoteId}/enshrine",
    build: (p) => ({ path: { creditNoteId: p.creditNoteId } }),
  }),
};
