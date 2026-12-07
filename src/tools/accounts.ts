import { z } from "zod";
import type { SevdeskClient } from "../client.js";

export const accountTools = {
  list_check_accounts: {
    description: "List all check accounts (bank accounts) from sevdesk",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(1000).optional().describe("Limit the number of results"),
      offset: z.number().int().min(0).optional().describe("Skip a number of results"),
    }),
    handler: async (client: SevdeskClient, params: {
      limit?: number;
      offset?: number;
    }) => {
      const { data, error } = await client.GET("/CheckAccount", {
        params: { query: { limit: params.limit, offset: params.offset } as any },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  get_check_account: {
    description: "Get a specific check account by ID",
    inputSchema: z.object({
      checkAccountId: z.number().int().positive().describe("The ID of the check account"),
    }),
    handler: async (client: SevdeskClient, params: { checkAccountId: number }) => {
      const { data, error } = await client.GET("/CheckAccount/{checkAccountId}", {
        params: {
          path: { checkAccountId: params.checkAccountId },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  get_check_account_balance: {
    description: "Get the current balance of a check account",
    inputSchema: z.object({
      checkAccountId: z.number().int().positive().describe("The ID of the check account"),
      date: z.string().max(1000).optional().describe("Date for the balance (Unix timestamp). Default: now"),
    }),
    handler: async (client: SevdeskClient, params: {
      checkAccountId: number;
      date?: string;
    }) => {
      const { data, error } = await client.GET("/CheckAccount/{checkAccountId}/getBalanceAtDate", {
        params: {
          path: { checkAccountId: params.checkAccountId },
          query: {
            date: params.date ?? new Date().toISOString().split('T')[0],
          },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  list_transactions: {
    description:
      "List transactions of a check account. To find transactions that still need to be booked/assigned use status=\"open\" " +
      "(sevdesk status 100). Status filtering is done by this server because sevdesk only supports filtering for booked transactions.",
    inputSchema: z.object({
      checkAccountId: z.number().int().positive().describe("The ID of the check account"),
      status: z
        .enum(["open", "linked", "private", "booked", "notBooked"])
        .optional()
        .describe("open = not yet booked/assigned (100), linked (200), private (300), booked (400), notBooked = everything except booked"),
      isBooked: z.boolean().optional().describe("Deprecated: true = status booked, false = status open"),
      onlyCredit: z.boolean().optional().describe("Only incoming payments"),
      onlyDebit: z.boolean().optional().describe("Only outgoing payments"),
      startDate: z.string().max(40).optional().describe("Only transactions from this date on (YYYY-MM-DD or Unix timestamp)"),
      endDate: z.string().max(40).optional().describe("Only transactions up to this date (YYYY-MM-DD or Unix timestamp)"),
      paymtPurpose: z.string().max(1000).optional().describe("Filter by payment purpose"),
      payeePayerName: z.string().max(1000).optional().describe("Filter by payee/payer name"),
      limit: z.number().int().min(1).max(1000).optional().describe("Maximum number of results (default 100)"),
      offset: z.number().int().min(0).optional().describe("Skip this many sevdesk results (use nextOffset from a previous call)"),
    }),
    handler: async (client: SevdeskClient, params: {
      checkAccountId: number;
      status?: "open" | "linked" | "private" | "booked" | "notBooked";
      isBooked?: boolean;
      onlyCredit?: boolean;
      onlyDebit?: boolean;
      startDate?: string;
      endDate?: string;
      paymtPurpose?: string;
      payeePayerName?: string;
      limit?: number;
      offset?: number;
    }) => {
      const STATUS: Record<string, string[]> = {
        open: ["100"], linked: ["200"], private: ["300"], booked: ["400"], notBooked: ["100", "200", "300"],
      };
      const status = params.status ?? (params.isBooked === true ? "booked" : params.isBooked === false ? "open" : undefined);
      const wanted = status ? new Set(STATUS[status]) : undefined;
      const limit = params.limit ?? 100;
      const date = (v?: string) => (v === undefined ? undefined : /^\d+$/.test(v) ? Number(v) : v);

      const baseQuery = {
        "checkAccount[id]": params.checkAccountId,
        "checkAccount[objectName]": "CheckAccount",
        // sevdesk only understands isBooked=true; the other states are filtered below.
        isBooked: status === "booked" ? true : undefined,
        onlyCredit: params.onlyCredit,
        onlyDebit: params.onlyDebit,
        startDate: date(params.startDate),
        endDate: date(params.endDate),
        paymtPurpose: params.paymtPurpose,
        payeePayerName: params.payeePayerName,
      };

      // Page through sevdesk until enough matching transactions are collected (bounded scan).
      const PAGE = wanted ? 500 : limit;
      const MAX_SCAN = 5000;
      let offset = params.offset ?? 0;
      let scanned = 0;
      const objects: any[] = [];
      let exhausted = false;
      while (objects.length < limit && scanned < MAX_SCAN) {
        const { data, error } = await client.GET("/CheckAccountTransaction", {
          params: { query: { ...baseQuery, limit: PAGE, offset } as any },
        });
        if (error) throw new Error(JSON.stringify(error));
        const page: any[] = Array.isArray((data as any)?.objects) ? (data as any).objects : [];
        if (!wanted) return data; // no client-side filtering needed: pass sevdesk's answer through unchanged
        let consumed = 0;
        for (const t of page) {
          offset++;
          consumed++;
          if (wanted.has(String(t?.status))) {
            objects.push(t);
            if (objects.length >= limit) break;
          }
        }
        scanned += consumed;
        // Only "exhausted" if the last sevdesk page was short and fully consumed.
        if (page.length < PAGE && consumed === page.length) {
          exhausted = true;
          break;
        }
      }
      return {
        objects,
        status,
        returned: objects.length,
        ...(exhausted ? {} : { nextOffset: offset, note: "More transactions may exist; call again with offset=nextOffset." }),
      };
    },
  },

  get_transaction: {
    description: "Get a specific transaction by ID",
    inputSchema: z.object({
      transactionId: z.number().int().positive().describe("The ID of the transaction"),
    }),
    handler: async (client: SevdeskClient, params: { transactionId: number }) => {
      const { data, error } = await client.GET("/CheckAccountTransaction/{checkAccountTransactionId}", {
        params: {
          path: { checkAccountTransactionId: params.transactionId },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  set_transaction_private: {
    description:
      "Mark a bank transaction as private (Privatentnahme/-einlage, sevdesk status 300) or undo it (back to open, status 100). " +
      "Only open transactions can be marked private and only private ones can be reset; booked, linked or enshrined transactions are refused.",
    inputSchema: z.object({
      transactionId: z.number().int().positive().describe("The ID of the transaction"),
      private: z.boolean().optional().describe("true (default) = mark as private, false = reset private transaction to open"),
    }),
    handler: async (client: SevdeskClient, params: { transactionId: number; private?: boolean }) => {
      const makePrivate = params.private ?? true;
      const { data: current, error: getError } = await client.GET("/CheckAccountTransaction/{checkAccountTransactionId}", {
        params: { path: { checkAccountTransactionId: params.transactionId } },
      });
      if (getError) throw new Error(JSON.stringify(getError));
      const tx = (current as any)?.objects?.[0] ?? (current as any)?.objects;
      const status = String(tx?.status ?? "");
      if (!status) throw new Error(`Transaction ${params.transactionId} not found`);
      if (tx?.enshrined) throw new Error("Transaction is enshrined (festgeschrieben) and cannot be changed");
      const from = makePrivate ? "100" : "300";
      if (status !== from) {
        const names: Record<string, string> = { "100": "open", "200": "linked", "300": "private", "350": "auto-booked", "400": "booked" };
        throw new Error(
          `Transaction ${params.transactionId} is ${names[status] ?? status}; ` +
            (makePrivate ? "only open transactions can be marked private" : "only private transactions can be reset to open")
        );
      }
      const { data, error } = await client.PUT("/CheckAccountTransaction/{checkAccountTransactionId}", {
        params: { path: { checkAccountTransactionId: params.transactionId } },
        body: { status: makePrivate ? 300 : 100 } as any,
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  create_transaction: {
    description: "Create a new transaction in a check account",
    inputSchema: z.object({
      checkAccountId: z.number().int().positive().describe("The ID of the check account"),
      amount: z.number().min(-1e9).max(1e9).describe("Transaction amount (positive for credit, negative for debit)"),
      valueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Value date (ISO date string YYYY-MM-DD)"),
      entryDate: z.string().max(1000).optional().describe("Entry date (ISO date string YYYY-MM-DD)"),
      paymtPurpose: z.string().max(1000).optional().describe("Payment purpose/description"),
      payeePayerName: z.string().max(1000).optional().describe("Name of payee or payer"),
      payeePayerAcctNo: z.string().max(1000).optional().describe("Account number of payee/payer"),
      payeePayerBankCode: z.string().max(1000).optional().describe("Bank code of payee/payer"),
    }),
    handler: async (client: SevdeskClient, params: {
      checkAccountId: number;
      amount: number;
      valueDate: string;
      entryDate?: string;
      paymtPurpose?: string;
      payeePayerName?: string;
      payeePayerAcctNo?: string;
      payeePayerBankCode?: string;
    }) => {
      const { data, error } = await client.POST("/CheckAccountTransaction", {
        body: {
          checkAccount: {
            id: params.checkAccountId,
            objectName: "CheckAccount",
          },
          amount: params.amount,
          valueDate: params.valueDate,
          entryDate: params.entryDate,
          paymtPurpose: params.paymtPurpose,
          payeePayerName: params.payeePayerName,
          payeePayerAcctNo: params.payeePayerAcctNo,
          payeePayerBankCode: params.payeePayerBankCode,
        } as any,
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },
};
