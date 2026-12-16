import { z } from "zod";
import { compact, endpointTool, ref, type Obj } from "./helpers.js";

/**
 * Exports (CSV/ZIP/DATEV) and reports (PDF lists). Results come back as base64 content or as an export job
 * whose progress / download info can be queried. DATEV exports never enshrine documents from here
 * (use the enshrine_* tools explicitly for that).
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const docFilterShape = {
  startDate: day.optional().describe("From date (YYYY-MM-DD)"),
  endDate: day.optional().describe("Until date (YYYY-MM-DD)"),
  contactId: z.number().int().positive().optional().describe("Only documents of this contact"),
  minAmount: z.number().int().min(0).optional().describe("Minimum amount"),
  maxAmount: z.number().int().min(0).optional().describe("Maximum amount"),
  limit: z.number().int().min(1).max(10000).optional().describe("Maximum number of rows"),
};
const payDateShape = {
  startPayDate: day.optional().describe("Paid from (YYYY-MM-DD)"),
  endPayDate: day.optional().describe("Paid until (YYYY-MM-DD)"),
};
const invoiceTypes = z
  .array(z.enum(["RE", "SR", "TR", "AR", "ER", "WKR", "MA"]))
  .min(1)
  .optional()
  .describe("Invoice types: RE=invoice, SR=cancellation, TR=partial, AR=advance, ER=final, WKR=recurring, MA=dunning");
const contactFilterShape = {
  zip: z.number().int().positive().optional(),
  city: z.string().max(200).optional(),
  countryId: z.number().int().positive().optional().describe("StaticCountry ID"),
  onlyPeople: z.boolean().optional().describe("Only persons (no organisations)"),
  withPersons: z.boolean().optional().describe("Include contact persons of organisations"),
  limit: z.number().int().min(1).max(10000).optional(),
};

/** Flattens nested objects/arrays into PHP-style bracket keys: {a:{b:[1]}} -> {"a[b][0]": 1}. */
function flatten(prefix: string, value: unknown, out: Obj = {}): Obj {
  if (value === undefined || value === null) return out;
  if (Array.isArray(value)) value.forEach((v, i) => flatten(`${prefix}[${i}]`, v, out));
  else if (typeof value === "object") for (const [k, v] of Object.entries(value)) flatten(`${prefix}[${k}]`, v, out);
  else out[prefix] = value;
  return out;
}

/** Builds the sevQuery deep-object parameter used by the export and report endpoints. */
function sevQuery(modelName: string, p: Obj, filter: Obj) {
  const f = compact(filter);
  return flatten("sevQuery", compact({ limit: p.limit, modelName, objectName: "SevQuery", filter: Object.keys(f).length ? f : undefined }));
}

const docFilter = (p: Obj) => ({
  startDate: p.startDate,
  endDate: p.endDate,
  contact: ref(p.contactId, "Contact"),
  startAmount: p.minAmount,
  endAmount: p.maxAmount,
  startPayDate: p.startPayDate,
  endPayDate: p.endPayDate,
  invoiceType: p.invoiceType,
  orderType: p.orderType,
});

const contactFilter = (p: Obj) => ({
  zip: p.zip,
  city: p.city,
  country: ref(p.countryId, "StaticCountry"),
  onlyPeople: p.onlyPeople,
  depth: p.withPersons,
});

const datevScope = z
  .string()
  .regex(/^[EXCDT]{1,5}$/)
  .describe("Letters of what to include: E=earnings, X=expenditure, T=transit/cash, C=cashregister, D=assets (e.g. 'EXTCD' for everything)");

export const exportTools = {
  export_invoices_csv: endpointTool({
    description: "Export invoices as CSV (base64)",
    inputSchema: z.object({ ...docFilterShape, invoiceType: invoiceTypes }),
    method: "GET",
    path: "/Export/invoiceCsv",
    build: (p) => ({ query: { download: false, ...sevQuery("Invoice", p, docFilter(p)) } }),
  }),

  export_invoices_zip: endpointTool({
    description: "Export invoice PDFs as ZIP archive (base64)",
    inputSchema: z.object({ ...docFilterShape, invoiceType: invoiceTypes }),
    method: "GET",
    path: "/Export/invoiceZip",
    build: (p) => ({ query: { download: false, ...sevQuery("Invoice", p, docFilter(p)) } }),
  }),

  export_credit_notes_csv: endpointTool({
    description: "Export credit notes as CSV (base64)",
    inputSchema: z.object(docFilterShape),
    method: "GET",
    path: "/Export/creditNoteCsv",
    build: (p) => ({ query: { download: false, ...sevQuery("CreditNote", p, docFilter(p)) } }),
  }),

  export_vouchers_csv: endpointTool({
    description: "Export vouchers as CSV (base64)",
    inputSchema: z.object({ ...docFilterShape, ...payDateShape }),
    method: "GET",
    path: "/Export/voucherListCsv",
    build: (p) => ({ query: { download: false, ...sevQuery("Voucher", p, docFilter(p)) } }),
  }),

  export_vouchers_zip: endpointTool({
    description: "Export voucher documents as ZIP archive (base64)",
    inputSchema: z.object({ ...docFilterShape, ...payDateShape }),
    method: "GET",
    path: "/Export/voucherZip",
    build: (p) => ({ query: { download: false, ...sevQuery("Voucher", p, docFilter(p)) } }),
  }),

  export_transactions_csv: endpointTool({
    description: "Export bank transactions as CSV (base64)",
    inputSchema: z.object({
      startDate: day.optional(),
      endDate: day.optional(),
      checkAccountId: z.number().int().positive().optional().describe("Only this bank account"),
      purpose: z.string().max(500).optional().describe("Text in the payment purpose"),
      name: z.string().max(500).optional().describe("Payer/payee name"),
      minAmount: z.number().int().optional(),
      maxAmount: z.number().int().optional(),
      limit: z.number().int().min(1).max(10000).optional(),
    }),
    method: "GET",
    path: "/Export/transactionsCsv",
    build: (p) => ({
      query: {
        download: false,
        ...sevQuery("CheckAccountTransaction", p, {
          startDate: p.startDate,
          endDate: p.endDate,
          checkAccount: ref(p.checkAccountId, "CheckAccount"),
          paymtPurpose: p.purpose,
          name: p.name,
          startAmount: p.minAmount,
          endAmount: p.maxAmount,
        }),
      },
    }),
  }),

  export_contacts_csv: endpointTool({
    description: "Export contacts as CSV (base64)",
    inputSchema: z.object(contactFilterShape),
    method: "GET",
    path: "/Export/contactListCsv",
    build: (p) => ({ query: { download: false, ...sevQuery("Contact", p, contactFilter(p)) } }),
  }),

  export_datev_csv: endpointTool({
    description: "DATEV export (CSV) for a period. Never enshrines documents.",
    inputSchema: z.object({
      startDate: z.string().regex(/^\d{9,11}$/).describe("Start (Unix timestamp)"),
      endDate: z.string().regex(/^\d{9,11}$/).describe("End (Unix timestamp)"),
      scope: datevScope,
      withUnpaidDocuments: z.boolean().optional(),
      withEnshrinedDocuments: z.boolean().optional(),
    }),
    method: "GET",
    path: "/Export/datevCSV",
    build: (p) => ({
      query: {
        Download: false,
        startDate: Number(p.startDate),
        endDate: Number(p.endDate),
        scope: p.scope,
        withUnpaidDocuments: p.withUnpaidDocuments,
        withEnshrinedDocuments: p.withEnshrinedDocuments,
        enshrine: false,
      },
    }),
  }),

  create_datev_csv_zip_export_job: endpointTool({
    description: "Start a DATEV CSV ZIP export job (returns a job ID; check with get_export_progress / get_export_job_download_info). Never enshrines documents.",
    inputSchema: z.object({
      startDate: day.describe("Start date (YYYY-MM-DD)"),
      endDate: day.describe("End date (YYYY-MM-DD)"),
      scope: datevScope,
      exportByPaydate: z.boolean().optional(),
      includeEnshrined: z.boolean().optional(),
      includeDocumentImages: z.boolean().optional(),
    }),
    method: "GET",
    path: "/Export/createDatevCsvZipExportJob",
    build: (p) => ({
      query: {
        startDate: p.startDate,
        endDate: p.endDate,
        scope: p.scope,
        exportByPaydate: p.exportByPaydate,
        includeEnshrined: p.includeEnshrined,
        includeDocumentImages: p.includeDocumentImages,
        enshrineDocuments: false,
      },
    }),
  }),

  create_datev_xml_zip_export_job: endpointTool({
    description: "Start a DATEV XML ZIP export job (returns a job ID; check with get_export_progress / get_export_job_download_info)",
    inputSchema: z.object({
      startDate: day.describe("Start date (YYYY-MM-DD)"),
      endDate: day.describe("End date (YYYY-MM-DD)"),
      scope: z.string().regex(/^[EXCDT]{1,5}$/).describe("Letters of document types to include (E=receipts outgoing, X=expenses, ...)"),
      exportByPaydate: z.boolean().optional(),
      includeEnshrined: z.boolean().optional(),
      includeExportedDocuments: z.boolean().optional(),
      includeDocumentXml: z.boolean().optional(),
    }),
    method: "GET",
    path: "/Export/createDatevXmlZipExportJob",
    build: (p) => ({
      query: {
        startDate: p.startDate,
        endDate: p.endDate,
        scope: p.scope,
        exportByPaydate: p.exportByPaydate,
        includeEnshrined: p.includeEnshrined,
        includeExportedDocuments: p.includeExportedDocuments,
        includeDocumentXml: p.includeDocumentXml,
      },
    }),
  }),

  generate_export_download_hash: endpointTool({
    description: "Generate the download hash for an export job",
    inputSchema: z.object({ jobId: z.string().min(1).max(100) }),
    method: "GET",
    path: "/Progress/generateDownloadHash",
    build: (p) => ({ query: { jobId: p.jobId } }),
  }),

  get_export_progress: endpointTool({
    description: "Get the progress of an export (by download hash)",
    inputSchema: z.object({ hash: z.string().min(1).max(200) }),
    method: "GET",
    path: "/Progress/getProgress",
    build: (p) => ({ query: { hash: p.hash } }),
  }),

  get_export_job_download_info: endpointTool({
    description: "Get the download info (URL, file name) of a finished export job",
    inputSchema: z.object({ jobId: z.string().min(1).max(100) }),
    method: "GET",
    path: "/ExportJob/jobDownloadInfo",
    build: (p) => ({ query: { jobId: p.jobId } }),
  }),

  // ---------------------------------------------------------------- reports
  report_invoice_list: endpointTool({
    description: "Invoice list as PDF report (base64)",
    inputSchema: z.object({ ...docFilterShape, invoiceType: invoiceTypes, view: z.string().max(50).optional().describe("Report view (default 'all')") }),
    method: "GET",
    path: "/Report/invoicelist",
    build: (p) => ({ query: { download: false, view: p.view ?? "all", ...sevQuery("Invoice", p, docFilter(p)) } }),
  }),

  report_order_list: endpointTool({
    description: "Order/quote list as PDF report (base64)",
    inputSchema: z.object({ ...docFilterShape, orderType: z.enum(["AN", "AB", "LI"]).optional(), view: z.string().max(50).optional().describe("Report view (default 'all')") }),
    method: "GET",
    path: "/Report/orderlist",
    build: (p) => ({ query: { download: false, view: p.view ?? "all", ...sevQuery("Order", p, docFilter(p)) } }),
  }),

  report_voucher_list: endpointTool({
    description: "Voucher list as PDF report (base64)",
    inputSchema: z.object({ ...docFilterShape, ...payDateShape }),
    method: "GET",
    path: "/Report/voucherlist",
    build: (p) => ({ query: { download: false, ...sevQuery("Voucher", p, docFilter(p)) } }),
  }),

  report_contact_list: endpointTool({
    description: "Contact list as PDF report (base64)",
    inputSchema: z.object(contactFilterShape),
    method: "GET",
    path: "/Report/contactlist",
    build: (p) => ({ query: { download: false, ...sevQuery("Contact", p, contactFilter(p)) } }),
  }),
};
