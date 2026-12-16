import { z } from "zod";
import type { SevdeskClient } from "../client.js";

export type Obj = Record<string, any>;
type Method = "GET" | "POST" | "PUT" | "DELETE";

/**
 * Calls a sevdesk endpoint by template path (e.g. "/Order/{orderId}") and throws on API errors.
 * Undefined query values are dropped by openapi-fetch.
 */
export async function api(
  client: SevdeskClient,
  method: Method,
  path: string,
  opts: { path?: Obj; query?: Obj; body?: unknown } = {},
): Promise<any> {
  const fn = (client as any)[method] as (p: string, o: Obj) => Promise<{ data?: unknown; error?: unknown }>;
  const init: Obj = { params: { path: opts.path, query: opts.query } };
  if (opts.body !== undefined) init.body = opts.body;
  const { data, error } = await fn.call(client, path, init);
  if (error) throw new Error(JSON.stringify(error));
  return data;
}

/** A sevdesk object reference {id, objectName}. */
export const ref = (id: number | string | undefined | null, objectName: string) =>
  id === undefined || id === null ? undefined : { id: Number(id), objectName };

/** Removes undefined values (shallow) so PUT bodies only contain changed fields. */
export function compact<T extends Obj>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export const id = (what: string) => z.number().int().positive().describe(`The ID of the ${what}`);
export const dateOrTs = z
  .string()
  .regex(/^(\d{9,11}|\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?)$/)
  .describe("Date as YYYY-MM-DD (or ISO date-time / Unix timestamp)");
export const sendType = z.enum(["VPR", "VPDF", "VM", "VP"]).describe("Send type: VPR=Print, VPDF=PDF, VM=Email, VP=Post");
export const bookingType = z
  .enum(["FULL_PAYMENT", "N", "CB", "CF", "O", "OF", "MTC"])
  .describe("Booking type: FULL_PAYMENT=full payment, N=partial payment, CB=cash discount (Skonto), O=other reduction, OF=reminder charges, MTC=monetary traffic costs");
export const templateKey = z.enum(["language", "template", "letterpaper", "payPal"]).describe("Which document parameter to change");

/**
 * Builds a simple tool that maps its validated input onto one sevdesk call.
 * `build` returns path params, query and body for the request.
 */
export function endpointTool<S extends z.ZodObject<any>>(def: {
  description: string;
  inputSchema: S;
  method: Method;
  path: string;
  build?: (p: z.infer<S>) => { path?: Obj; query?: Obj; body?: unknown };
}) {
  return {
    description: def.description,
    inputSchema: def.inputSchema,
    handler: async (client: SevdeskClient, params: z.infer<S>) => {
      const req = def.build ? def.build(params) : {};
      return api(client, def.method, def.path, req);
    },
  };
}

// ---------------------------------------------------------------------------
// E-mail guardrails shared by all "send via e-mail" tools
// ---------------------------------------------------------------------------

/**
 * Optional recipient allowlist (EMAIL_ALLOWED_RECIPIENTS="a@b.de,@kunde.de").
 * Limits what a prompt-injected model can exfiltrate via the send_*_by_email tools.
 */
export function assertRecipientAllowed(email: string): void {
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

export const emailShape = {
  toEmail: z.email().describe("Recipient email address"),
  subject: z.string().min(1).max(250).describe("Email subject"),
  text: z.string().min(1).max(10000).describe("Email body text"),
  copy: z.boolean().optional().describe("Send a copy to your own email"),
  additionalAttachments: z
    .string()
    .regex(/^\d+(,\d+){0,9}$/)
    .optional()
    .describe("Additional document IDs to attach, comma-separated (only if EMAIL_ALLOW_ATTACHMENTS=true on the server)"),
  ccEmail: z.email().optional().describe("CC email address"),
  bccEmail: z.email().optional().describe("BCC email address (only if EMAIL_ALLOW_BCC=true on the server)"),
};

export type EmailParams = {
  toEmail: string;
  subject: string;
  text: string;
  copy?: boolean;
  additionalAttachments?: string;
  ccEmail?: string;
  bccEmail?: string;
};

/** Validates e-mail params against the server's guardrails and returns the request body. */
export function emailBody(params: EmailParams) {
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
  return {
    toEmail: params.toEmail,
    subject: params.subject,
    text: params.text,
    copy: params.copy,
    additionalAttachments: params.additionalAttachments,
    ccEmail: params.ccEmail,
    bccEmail: params.bccEmail,
  };
}
