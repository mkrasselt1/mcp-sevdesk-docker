import { z } from "zod";
import { compact, dateOrTs, endpointTool, id } from "./helpers.js";

/** Bank account administration, transaction maintenance, booking guidance and account-wide settings. */

export const systemTools = {
  // ------------------------------------------------------------- bank accounts
  create_clearing_account: endpointTool({
    description: "Create a clearing account (Verrechnungskonto), e.g. for cash or PayPal",
    inputSchema: z.object({
      name: z.string().min(1).max(200),
      accountingNumber: z.number().int().positive().optional().describe("Booking account number (e.g. 1360)"),
    }),
    method: "POST",
    path: "/CheckAccount/Factory/clearingAccount",
    build: (p) => ({ body: compact({ name: p.name, accountingNumber: p.accountingNumber }) }),
  }),

  create_file_import_account: endpointTool({
    description: "Create a bank account that is filled by importing CSV/MT940 files",
    inputSchema: z.object({
      name: z.string().min(1).max(200),
      importType: z.enum(["CSV", "MT940"]),
      iban: z.string().max(34).optional(),
      accountingNumber: z.number().int().positive().optional(),
    }),
    method: "POST",
    path: "/CheckAccount/Factory/fileImportAccount",
    build: (p) => ({ body: compact({ name: p.name, importType: p.importType, iban: p.iban, accountingNumber: p.accountingNumber }) }),
  }),

  update_check_account: endpointTool({
    description: "Change a bank account (name, default account, status, auto mapping, ...). Only the given fields change.",
    inputSchema: z.object({
      checkAccountId: id("check account"),
      name: z.string().min(1).max(200).optional(),
      defaultAccount: z.boolean().optional(),
      archived: z.boolean().optional().describe("true = archive (status 0), false = active (status 100)"),
      autoMapTransactions: z.boolean().optional().describe("Let sevdesk assign transactions automatically"),
      accountingNumber: z.number().int().positive().optional(),
      currency: z.string().length(3).optional(),
    }),
    method: "PUT",
    path: "/CheckAccount/{checkAccountId}",
    build: (p) => ({
      path: { checkAccountId: p.checkAccountId },
      body: compact({
        name: p.name,
        defaultAccount: p.defaultAccount === undefined ? undefined : p.defaultAccount ? 1 : 0,
        status: p.archived === undefined ? undefined : p.archived ? 0 : 100,
        autoMapTransactions: p.autoMapTransactions === undefined ? undefined : p.autoMapTransactions ? 1 : 0,
        accountingNumber: p.accountingNumber,
        currency: p.currency,
      }),
    }),
  }),

  delete_check_account: endpointTool({
    description: "Delete a bank account permanently",
    inputSchema: z.object({ checkAccountId: id("check account") }),
    method: "DELETE",
    path: "/CheckAccount/{checkAccountId}",
    build: (p) => ({ path: { checkAccountId: p.checkAccountId } }),
  }),

  // ---------------------------------------------------------- transactions
  update_transaction: endpointTool({
    description: "Change a bank transaction (date, amount, purpose, payer/payee). Only the given fields change.",
    inputSchema: z.object({
      transactionId: id("transaction"),
      valueDate: dateOrTs.optional(),
      amount: z.number().min(-1e9).max(1e9).optional(),
      paymtPurpose: z.string().max(2000).optional().describe("Payment purpose"),
      payeePayerName: z.string().max(500).optional(),
    }),
    method: "PUT",
    path: "/CheckAccountTransaction/{checkAccountTransactionId}",
    build: (p) => ({
      path: { checkAccountTransactionId: p.transactionId },
      body: compact({ valueDate: p.valueDate, amount: p.amount, paymtPurpose: p.paymtPurpose, payeePayerName: p.payeePayerName }),
    }),
  }),

  delete_transaction: endpointTool({
    description: "Delete a bank transaction permanently",
    inputSchema: z.object({ transactionId: id("transaction") }),
    method: "DELETE",
    path: "/CheckAccountTransaction/{checkAccountTransactionId}",
    build: (p) => ({ path: { checkAccountTransactionId: p.transactionId } }),
  }),

  enshrine_transaction: endpointTool({
    description: "Enshrine (festschreiben) a bank transaction. IRREVERSIBLE.",
    inputSchema: z.object({ transactionId: id("transaction") }),
    method: "PUT",
    path: "/CheckAccountTransaction/{checkAccountTransactionId}/enshrine",
    build: (p) => ({ path: { checkAccountTransactionId: p.transactionId } }),
  }),

  // ---------------------------------------------------------- booking guidance
  get_receipt_guidance_all_accounts: endpointTool({
    description: "List all booking accounts (AccountDatev IDs) with allowed tax rules, for creating voucher positions",
    inputSchema: z.object({}),
    method: "GET",
    path: "/ReceiptGuidance/forAllAccounts",
  }),

  get_receipt_guidance_for_account_number: endpointTool({
    description: "Get booking guidance for an account number (e.g. 4930 / 6815)",
    inputSchema: z.object({ accountNumber: z.number().int().positive() }),
    method: "GET",
    path: "/ReceiptGuidance/forAccountNumber",
    build: (p) => ({ query: { accountNumber: p.accountNumber } }),
  }),

  get_receipt_guidance_for_tax_rule: endpointTool({
    description: "Get the booking accounts allowed for a tax rule",
    inputSchema: z.object({ taxRule: z.string().regex(/^[A-Z_0-9]{1,50}$/).describe("Tax rule code, e.g. 'USTPFL_UMS_EINN'") }),
    method: "GET",
    path: "/ReceiptGuidance/forTaxRule",
    build: (p) => ({ query: { taxRule: p.taxRule } }),
  }),

  get_receipt_guidance_for_revenue: endpointTool({
    description: "List booking accounts for revenue (Einnahmen)",
    inputSchema: z.object({}),
    method: "GET",
    path: "/ReceiptGuidance/forRevenue",
  }),

  get_receipt_guidance_for_expense: endpointTool({
    description: "List booking accounts for expenses (Ausgaben)",
    inputSchema: z.object({}),
    method: "GET",
    path: "/ReceiptGuidance/forExpense",
  }),

  // ----------------------------------------------------------------- misc
  get_text_placeholders: endpointTool({
    description: "List the placeholders usable in texts of invoices, orders, credit notes, letters and emails",
    inputSchema: z.object({
      objectName: z.enum(["Invoice", "CreditNote", "Order", "Contact", "Letter", "Email"]),
      subObjectName: z.enum(["Invoice", "CreditNote", "Order", "Contact", "Letter"]).optional(),
    }),
    method: "GET",
    path: "/Textparser/fetchDictionaryEntriesByType",
    build: (p) => ({ query: { objectName: p.objectName, subObjectName: p.subObjectName } }),
  }),

  get_bookkeeping_system_version: endpointTool({
    description: "Get the sevdesk bookkeeping system version of the account (1.0 or 2.0)",
    inputSchema: z.object({}),
    method: "GET",
    path: "/Tools/bookkeepingSystemVersion",
  }),

  list_letterpapers: endpointTool({
    description: "List available letterpapers (Briefpapier) with thumbnails",
    inputSchema: z.object({}),
    method: "GET",
    path: "/DocServer/getLetterpapersWithThumb",
  }),

  list_document_templates: endpointTool({
    description: "List available document templates with thumbnails",
    inputSchema: z.object({ type: z.enum(["Invoice", "invoicereminder", "Order", "Contractnote", "Packinglist", "Letter", "Creditnote"]).optional() }),
    method: "GET",
    path: "/DocServer/getTemplatesWithThumb",
    build: (p) => ({ query: { type: p.type } }),
  }),

  update_export_config: endpointTool({
    description: "Change the DATEV export configuration (accountant number, client number, start of the fiscal year)",
    inputSchema: z.object({
      sevClientId: id("sevdesk client (account), see sevClient.id of any object"),
      accountantNumber: z.number().int().positive(),
      accountantClientNumber: z.number().int().positive(),
      accountingYearBegin: dateOrTs.describe("Start of the fiscal year"),
    }),
    method: "PUT",
    path: "/SevClient/{SevClientId}/updateExportConfig",
    build: (p) => ({
      path: { SevClientId: p.sevClientId },
      body: { accountantNumber: p.accountantNumber, accountantClientNumber: p.accountantClientNumber, accountingYearBegin: p.accountingYearBegin },
    }),
  }),
};

