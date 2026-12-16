import { z } from "zod";
import type { SevdeskClient } from "../client.js";
import { summarizePosition } from "./document-search.js";
import { emailBody, emailShape, type EmailParams } from "./helpers.js";

export const invoiceTools = {
  list_invoices: {
    description: "List all invoices from sevdesk. Supports filtering and pagination.",
    inputSchema: z.object({
      status: z.enum(["100", "200", "1000"]).optional().describe("Invoice status: 100=Draft, 200=Open, 1000=Paid"),
      invoiceNumber: z.string().max(1000).optional().describe("Filter by invoice number"),
      contactId: z.number().int().positive().optional().describe("Only invoices of this customer (contact ID)"),
      startDate: z.string().max(1000).optional().describe("Filter by start date (Unix timestamp)"),
      endDate: z.string().max(1000).optional().describe("Filter by end date (Unix timestamp)"),
      limit: z.number().int().min(1).max(1000).optional().describe("Limit the number of results"),
      offset: z.number().int().min(0).optional().describe("Skip a number of results"),
    }),
    handler: async (client: SevdeskClient, params: {
      status?: "100" | "200" | "1000";
      invoiceNumber?: string;
      contactId?: number;
      startDate?: string;
      endDate?: string;
      limit?: number;
      offset?: number;
    }) => {
      const { data, error } = await client.GET("/Invoice", {
        params: {
          query: {
            status: params.status ? Number(params.status) : undefined,
            invoiceNumber: params.invoiceNumber,
            "contact[id]": params.contactId,
            "contact[objectName]": params.contactId ? "Contact" : undefined,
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

  get_invoice: {
    description: "Get a specific invoice by ID from sevdesk, optionally with its line items (positions)",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice to retrieve"),
      includePositions: z.boolean().optional().describe("Also return the line items of the invoice (default: false)"),
    }),
    handler: async (client: SevdeskClient, params: { invoiceId: number; includePositions?: boolean }) => {
      const { data, error } = await client.GET("/Invoice/{invoiceId}", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      if (!params.includePositions) return data;
      const pos = await client.GET("/InvoicePos", {
        params: { query: { "invoice[id]": params.invoiceId, "invoice[objectName]": "Invoice", limit: 1000 } as any },
      });
      if (pos.error) throw new Error(JSON.stringify(pos.error));
      const positions = ((pos.data as any)?.objects ?? [])
        .sort((a: any, b: any) => Number(a.positionNumber ?? 0) - Number(b.positionNumber ?? 0))
        .map(summarizePosition);
      return { ...(data as object), positions };
    },
  },

  get_invoice_pdf: {
    description: "Get the PDF of an invoice as base64 encoded string. Never marks the invoice as sent.",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice"),
      download: z.boolean().optional().describe("Whether to download the PDF"),
    }),
    handler: async (client: SevdeskClient, params: {
      invoiceId: number;
      download?: boolean;
    }) => {
      const { data, error } = await client.GET("/Invoice/{invoiceId}/getPdf", {
        params: {
          path: { invoiceId: params.invoiceId },
          query: {
            download: params.download,
            // Always true: a read-only tool must not change the invoice status.
            preventSendBy: true,
          },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  send_invoice_by_email: {
    description: "Send an invoice via email",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice to send"),
      ...emailShape,
    }),
    handler: async (client: SevdeskClient, params: EmailParams & { invoiceId: number }) => {
      const body = emailBody(params);
      const { data, error } = await client.POST("/Invoice/{invoiceId}/sendViaEmail", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
        body: body as any,
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  mark_invoice_as_sent: {
    description: "Mark an invoice as sent. Unless sendDraft=true this finalizes the invoice (status change, bookings for reports).",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice"),
      sendType: z.enum(["VPR", "VPDF", "VM", "VP"]).describe("Send type: VPR=Print, VPDF=PDF, VM=Email, VP=Post"),
      sendDraft: z.boolean().optional().describe("true = internal draft only, does not alter status (default: false)"),
    }),
    handler: async (client: SevdeskClient, params: {
      invoiceId: number;
      sendType: "VPR" | "VPDF" | "VM" | "VP";
      sendDraft?: boolean;
    }) => {
      const { data, error } = await client.PUT("/Invoice/{invoiceId}/sendBy", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
        body: {
          sendType: params.sendType,
          sendDraft: params.sendDraft ?? false,
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },

  book_invoice: {
    description: "Book an invoice (mark it as paid)",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice to book"),
      amount: z.number().positive().max(1e9).describe("Received amount as a positive number"),
      date: z.string().regex(/^(\d{9,11}|\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?)$/).describe("Booking date: YYYY-MM-DD or Unix timestamp"),
      type: z.enum(["FULL_PAYMENT", "N", "CB", "CF", "O", "OF", "MTC"]).describe("Booking type: FULL_PAYMENT=full payment, N=partial payment, CB=reduced due to cash discount (Skonto), O=reduced/higher for other reasons, OF=higher due to reminder charges, MTC=reduced due to monetary traffic costs"),
      checkAccountId: z.number().int().positive().describe("ID of the check account"),
      checkAccountTransactionId: z.number().int().positive().optional().describe("ID of an existing transaction to link"),
      createFeed: z.boolean().optional().describe("Create a feed entry"),
    }),
    handler: async (client: SevdeskClient, params: {
      invoiceId: number;
      amount: number;
      date: string;
      type: "FULL_PAYMENT" | "N" | "CB" | "CF" | "O" | "OF" | "MTC";
      checkAccountId: number;
      checkAccountTransactionId?: number;
      createFeed?: boolean;
    }) => {
      const { data, error } = await client.PUT("/Invoice/{invoiceId}/bookAmount", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
        body: {
          amount: params.amount,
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

  cancel_invoice: {
    description: "Cancel an invoice (creates a cancellation invoice)",
    inputSchema: z.object({
      invoiceId: z.number().int().positive().describe("The ID of the invoice to cancel"),
    }),
    handler: async (client: SevdeskClient, params: { invoiceId: number }) => {
      const { data, error } = await client.POST("/Invoice/{invoiceId}/cancelInvoice", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
      });
      if (error) throw new Error(JSON.stringify(error));
      return data;
    },
  },
};
