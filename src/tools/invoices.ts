import { z } from "zod";
import type { SevdeskClient } from "../client.js";
import { summarizePosition } from "./document-search.js";

/**
 * Optional recipient allowlist (EMAIL_ALLOWED_RECIPIENTS="a@b.de,@kunde.de").
 * Limits what a prompt-injected model can exfiltrate via send_invoice_by_email.
 */
function assertRecipientAllowed(email: string): void {
  const list = (process.env.EMAIL_ALLOWED_RECIPIENTS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) {
    if (process.env.EMAIL_ALLOW_ANY_RECIPIENT === "true") return;
    throw new Error("Sending e-mails is disabled: set EMAIL_ALLOWED_RECIPIENTS (or EMAIL_ALLOW_ANY_RECIPIENT=true) on the server");
  }
  const addr = email.toLowerCase();
  const domain = addr.slice(addr.lastIndexOf("@"));
  if (!list.includes(addr) && !list.includes(domain)) {
    throw new Error(`Recipient ${email} is not in EMAIL_ALLOWED_RECIPIENTS`);
  }
}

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
      toEmail: z.email().describe("Recipient email address"),
      subject: z.string().min(1).max(250).describe("Email subject"),
      text: z.string().min(1).max(10000).describe("Email body text"),
      copy: z.boolean().optional().describe("Send a copy to your own email"),
      additionalAttachments: z.string().regex(/^\d+(,\d+){0,9}$/).optional().describe("Additional document IDs to attach, comma-separated (only if EMAIL_ALLOW_ATTACHMENTS=true on the server)"),
      ccEmail: z.email().optional().describe("CC email address"),
      bccEmail: z.email().optional().describe("BCC email address (only if EMAIL_ALLOW_BCC=true on the server)"),
    }),
    handler: async (client: SevdeskClient, params: {
      invoiceId: number;
      toEmail: string;
      subject: string;
      text: string;
      copy?: boolean;
      additionalAttachments?: string;
      ccEmail?: string;
      bccEmail?: string;
    }) => {
      if (params.additionalAttachments && process.env.EMAIL_ALLOW_ATTACHMENTS !== "true") {
        throw new Error("Additional attachments are disabled on this server (EMAIL_ALLOW_ATTACHMENTS)");
      }
      assertRecipientAllowed(params.toEmail);
      if (params.ccEmail) assertRecipientAllowed(params.ccEmail);
      if (params.bccEmail) {
        if (process.env.EMAIL_ALLOW_BCC !== "true") {
          throw new Error("BCC recipients are disabled on this server (EMAIL_ALLOW_BCC)");
        }
        assertRecipientAllowed(params.bccEmail);
      }
      const { data, error } = await client.POST("/Invoice/{invoiceId}/sendViaEmail", {
        params: {
          path: { invoiceId: params.invoiceId },
        },
        body: {
          toEmail: params.toEmail,
          subject: params.subject,
          text: params.text,
          copy: params.copy,
          additionalAttachments: params.additionalAttachments,
          ccEmail: params.ccEmail,
          bccEmail: params.bccEmail,
        } as any,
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
