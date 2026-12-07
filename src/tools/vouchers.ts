import { z } from "zod";
import type { SevdeskClient } from "../client.js";

export const voucherTools = {
  list_vouchers: {
    description: "List all vouchers (receipts/expenses) from sevdesk",
    inputSchema: z.object({
      status: z.enum(["50", "100", "1000"]).optional().describe("Voucher status: 50=Draft, 100=Unpaid, 1000=Paid"),
      creditDebit: z.enum(["C", "D"]).optional().describe("C = expense voucher (you bought something), D = revenue voucher (you sold something)"),
      descriptionLike: z.string().max(1000).optional().describe("Filter by description (partial match)"),
      startDate: z.string().max(1000).optional().describe("Filter by start date (Unix timestamp)"),
      endDate: z.string().max(1000).optional().describe("Filter by end date (Unix timestamp)"),
      limit: z.number().int().min(1).max(1000).optional().describe("Limit the number of results"),
      offset: z.number().int().min(0).optional().describe("Skip a number of results"),
    }),
    handler: async (client: SevdeskClient, params: {
      status?: "50" | "100" | "1000";
      creditDebit?: "C" | "D";
      descriptionLike?: string;
      startDate?: string;
      endDate?: string;
      limit?: number;
      offset?: number;
    }) => {
      const { data, error } = await client.GET("/Voucher", {
        params: {
          query: {
            status: params.status ? Number(params.status) : undefined,
            creditDebit: params.creditDebit,
            descriptionLike: params.descriptionLike,
            startDate: params.startDate ? Number(params.startDate) : undefined,
            endDate: params.endDate ? Number(params.endDate) : undefined,
            limit: params.limit,
            offset: params.offset,
          } as any,
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  get_voucher: {
    description: "Get a specific voucher by ID from sevdesk",
    inputSchema: z.object({
      voucherId: z.number().int().positive().describe("The ID of the voucher to retrieve"),
    }),
    handler: async (client: SevdeskClient, params: { voucherId: number }) => {
      const { data, error } = await client.GET("/Voucher/{voucherId}", {
        params: {
          path: { voucherId: params.voucherId },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  book_voucher: {
    description: "Book a payment on a voucher (mark it as (partially) paid). Always pass the paid amount as a POSITIVE number – the sign is set automatically: expense vouchers (creditDebit C, outgoing payment) are booked as negative amounts, revenue vouchers (D) as positive.",
    inputSchema: z.object({
      voucherId: z.number().int().positive().describe("The ID of the voucher to book"),
      amount: z.number().positive().max(1e9).describe("Paid amount as a positive number (sign is derived from the voucher type)"),
      date: z.string().regex(/^(\d{9,11}|\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?)$/).describe("Booking date: YYYY-MM-DD or Unix timestamp"),
      type: z.enum(["FULL_PAYMENT", "N", "CB", "CF", "O", "OF", "MTC"]).describe("Booking type: FULL_PAYMENT=full payment, N=partial payment, CB=reduced due to cash discount (Skonto), O=reduced/higher for other reasons, OF=higher due to reminder charges, MTC=reduced due to monetary traffic costs"),
      checkAccountId: z.number().int().positive().describe("ID of the check account"),
      checkAccountTransactionId: z.number().int().positive().optional().describe("ID of an existing transaction to link"),
      createFeed: z.boolean().optional().describe("Create a feed entry"),
    }),
    handler: async (client: SevdeskClient, params: {
      voucherId: number;
      amount: number;
      date: string;
      type: "FULL_PAYMENT" | "N" | "CB" | "CF" | "O" | "OF" | "MTC";
      checkAccountId: number;
      checkAccountTransactionId?: number;
      createFeed?: boolean;
    }) => {
      // sevdesk expects outgoing payments (expense vouchers, creditDebit "C") as negative amounts.
      // A positive amount on an expense voucher would increase the open amount instead of paying it.
      const { data: voucherData, error: voucherError } = await client.GET("/Voucher/{voucherId}", {
        params: { path: { voucherId: params.voucherId } },
      });
      if (voucherError) throw new Error(JSON.stringify(voucherError));
      const voucher = (voucherData as any)?.objects?.[0] ?? (voucherData as any)?.objects;
      const creditDebit = voucher?.creditDebit;
      if (creditDebit !== "C" && creditDebit !== "D") {
        throw new Error(`Could not determine creditDebit of voucher ${params.voucherId}`);
      }
      const amount = creditDebit === "C" ? -Math.abs(params.amount) : Math.abs(params.amount);
      const { data, error } = await client.PUT("/Voucher/{voucherId}/bookAmount", {
        params: {
          path: { voucherId: params.voucherId },
        },
        body: {
          amount,
          date: params.date,
          type: params.type,
          checkAccount: {
            id: params.checkAccountId,
            objectName: "CheckAccount",
          },
          checkAccountTransaction: params.checkAccountTransactionId
            ? {
                id: params.checkAccountTransactionId,
                objectName: "CheckAccountTransaction",
              }
            : undefined,
          createFeed: params.createFeed,
        } as any,
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  get_voucher_positions: {
    description: "Get all positions (line items) of a voucher",
    inputSchema: z.object({
      voucherId: z.number().int().positive().describe("The ID of the voucher"),
    }),
    handler: async (client: SevdeskClient, params: { voucherId: number }) => {
      const { data, error } = await client.GET("/VoucherPos", {
        params: {
          query: {
            "voucher[id]": params.voucherId,
            "voucher[objectName]": "Voucher",
          } as any,
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  upload_voucher_file: {
    description: "Upload a receipt file (image/PDF) to sevdesk's temporary storage. Returns an internal filename that must then be attached to a voucher via saveVoucher; voucherId is informational only.",
    inputSchema: z.object({
      voucherId: z.number().int().positive().optional().describe("The ID of the voucher (informational only)"),
      fileName: z.string().min(1).max(200).regex(/^[^\/\\\0]+$/).describe("Name of the file"),
      base64Content: z.string().max(14_000_000).regex(/^[A-Za-z0-9+/\r\n]+={0,2}$/).describe("Base64 encoded file content (max ~10 MB)"),
      creditDebit: z.enum(["C", "D"]).optional().describe("C = expense receipt (default), D = revenue receipt"),
    }),
    handler: async (client: SevdeskClient, params: {
      voucherId?: number;
      fileName: string;
      base64Content: string;
      creditDebit?: "C" | "D";
    }) => {
      const { data, error } = await client.POST("/Voucher/Factory/uploadTempFile", {
        body: {
          content: params.base64Content,
          filename: params.fileName,
          base64: true,
          creditDebit: params.creditDebit ?? "C",
        } as any,
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },
};
