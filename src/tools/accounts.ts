import { z } from "zod";
import type { SevdeskClient } from "../client.js";


/** Transaction states that can carry links to vouchers/invoices (linked, auto-booked, booked). */
const LINKABLE_STATUS = new Set(["200", "350", "400"]);
const MAX_ASSIGNMENT_LOOKUPS = 50;

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    })
  );
  return out;
}

const first = (data: any) => (Array.isArray(data?.objects) ? data.objects[0] : data?.objects);

/**
 * Looks up which vouchers / invoices / credit notes a bank transaction is booked on.
 * Uses sevdesk's CheckAccountTransactionLog (not part of the bundled OpenAPI spec), so the result is
 * parsed defensively; on unexpected responses the transaction is returned with an explanatory note.
 */
async function loadAssignments(client: SevdeskClient, transactions: any[]): Promise<{ note?: string }> {
  const raw = client as any;
  const detailCache = new Map<string, Promise<any>>();
  const details = (objectName: string, id: string) => {
    const key = `${objectName}:${id}`;
    if (!detailCache.has(key)) {
      const routes: Record<string, [string, string]> = {
        Voucher: ["/Voucher/{voucherId}", "voucherId"],
        Invoice: ["/Invoice/{invoiceId}", "invoiceId"],
        CheckAccountTransaction: ["/CheckAccountTransaction/{checkAccountTransactionId}", "checkAccountTransactionId"],
      };
      const route = Object.prototype.hasOwnProperty.call(routes, objectName) ? routes[objectName] : undefined;
      detailCache.set(
        key,
        route
          ? raw
              .GET(route[0], { params: { path: { [route[1]]: Number(id) } } })
              .then(({ data }: any) => first(data))
              .catch(() => undefined)
          : Promise.resolve(undefined)
      );
    }
    return detailCache.get(key)!;
  };

  const candidates = transactions.filter((t) => LINKABLE_STATUS.has(String(t?.status)));
  for (const t of transactions) if (!LINKABLE_STATUS.has(String(t?.status))) t.assignments = [];
  const todo = candidates.slice(0, MAX_ASSIGNMENT_LOOKUPS);
  let failures = 0;

  await pool(todo, 4, async (t) => {
    const { data, error } = await raw.GET("/CheckAccountTransactionLog", {
      params: {
        query: {
          "checkAccountTransaction[id]": Number(t.id),
          "checkAccountTransaction[objectName]": "CheckAccountTransaction",
        },
      },
    });
    if (error || !Array.isArray(data?.objects)) {
      failures++;
      t.assignments = null;
      return;
    }
    const transfers = await Promise.all(
      (["targetTransaction", "sourceTransaction"] as const)
        .filter((k) => t?.[k]?.id != null)
        .map(async (k) => {
          const other = await details("CheckAccountTransaction", String(t[k].id));
          return {
            type: "Transfer",
            direction: k === "targetTransaction" ? "to" : "from",
            transactionId: String(t[k].id),
            checkAccountId: other?.checkAccount?.id,
          };
        })
    );
    const linked = await Promise.all(
      data.objects.map(async (log: any) => {
        const obj = log?.object ?? log?.voucher ?? log?.invoice ?? log?.creditNote;
        const objectName = String(obj?.objectName ?? "");
        const id = obj?.id != null ? String(obj.id) : "";
        const entry: Record<string, unknown> = {
          type: objectName || "unknown",
          id,
          amount: log?.amount ?? log?.amountPayed ?? log?.ammount,
          bookingDate: log?.bookingDate ?? log?.create,
        };
        if (!objectName) entry.raw = JSON.stringify(log).slice(0, 400);
        const d = id && objectName ? await details(objectName, id) : undefined;
        if (d && objectName === "Voucher") {
          Object.assign(entry, {
            supplierName: d.supplierName, description: d.description, voucherDate: d.voucherDate,
            sumGross: d.sumGross, creditDebit: d.creditDebit, status: d.status,
          });
        } else if (d && objectName === "Invoice") {
          Object.assign(entry, {
            invoiceNumber: d.invoiceNumber, invoiceDate: d.invoiceDate, sumGross: d.sumGross,
            status: d.status, contactName: d.addressName ?? d.address?.split?.("\n")?.[0],
          });
        }
        return entry;
      })
    );
    t.assignments = [...transfers, ...linked];
  });

  const notes: string[] = [];
  if (candidates.length > todo.length) {
    notes.push(`Assignments were looked up for the first ${MAX_ASSIGNMENT_LOOKUPS} linked/booked transactions only.`);
    for (const t of candidates.slice(MAX_ASSIGNMENT_LOOKUPS)) t.assignments = undefined;
  }
  if (failures) notes.push(`Assignments could not be loaded for ${failures} transaction(s) (sevdesk CheckAccountTransactionLog unavailable).`);
  return notes.length ? { note: notes.join(" ") } : {};
}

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
      "(sevdesk status 100). Status filtering is done by this server because sevdesk only supports filtering for booked transactions. " +
      "Each transaction gets an 'assignments' list with the vouchers/invoices it is booked on (supplier, number, amount).",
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
      includeAssignments: z
        .boolean()
        .optional()
        .describe("Add the vouchers/invoices each transaction is booked on (field 'assignments'; default true)"),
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
      includeAssignments?: boolean;
    }) => {
      const withAssignments = params.includeAssignments ?? true;
      const STATUS: Record<string, string[]> = {
        open: ["100"], linked: ["200"], private: ["300"], booked: ["400"], notBooked: ["100", "200", "300"],
      };
      const status = params.status ?? (params.isBooked === true ? "booked" : params.isBooked === false ? "open" : undefined);
      const statusSet = status ? new Set(STATUS[status]) : undefined;
      const sign = params.onlyCredit && !params.onlyDebit ? 1 : params.onlyDebit && !params.onlyCredit ? -1 : 0;
      const wanted = statusSet || sign
        ? {
            has: (t: any) =>
              (!statusSet || statusSet.has(String(t?.status))) &&
              (!sign || Math.sign(Number(t?.amount)) === sign),
          }
        : undefined;
      const limit = params.limit ?? 100;
      const date = (v?: string) => (v === undefined ? undefined : /^\d+$/.test(v) ? Number(v) : v);

      const baseQuery = {
        "checkAccount[id]": params.checkAccountId,
        "checkAccount[objectName]": "CheckAccount",
        // sevdesk only understands isBooked=true; the other states are filtered below.
        isBooked: status === "booked" ? true : undefined,
        // onlyCredit/onlyDebit are NOT passed to sevdesk: it treats them inverted (verified live). Filtered below by sign.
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
        if (!wanted) {
          // no status filter: pass sevdesk's page through, enriched with assignments
          const extra = withAssignments ? await loadAssignments(client, page) : {};
          return { ...(data as object), ...extra };
        }
        let consumed = 0;
        for (const t of page) {
          offset++;
          consumed++;
          if (wanted.has(t)) {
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
      const extra = withAssignments ? await loadAssignments(client, objects) : {};
      return {
        objects,
        status,
        returned: objects.length,
        ...extra,
        ...(exhausted ? {} : { nextOffset: offset, note: "More transactions may exist; call again with offset=nextOffset." }),
      };
    },
  },

  get_transaction: {
    description: "Get a specific transaction by ID, including the vouchers/invoices it is booked on ('assignments')",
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
      const objects = Array.isArray((data as any)?.objects) ? (data as any).objects : [];
      const extra = await loadAssignments(client, objects);
      return { ...(data as object), ...extra };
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
