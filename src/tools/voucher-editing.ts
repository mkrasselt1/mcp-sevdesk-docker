import { z } from "zod";
import type { SevdeskClient } from "../client.js";
import { api, compact, dateOrTs, endpointTool, id, ref, type Obj } from "./helpers.js";

/**
 * Create and edit vouchers (Belege) with their booking lines. Booking accounts (accountDatevId) can be looked
 * up with the receipt guidance tools (get_receipt_guidance_*).
 */

const voucherPositionSchema = z.object({
  accountDatevId: z.number().int().positive().describe("Booking account (AccountDatev ID, see get_receipt_guidance_*)"),
  sum: z.number().min(-1e9).max(1e9).describe("Amount of the line (net unless net=false)"),
  net: z.boolean().optional().describe("true = sum is net (default), false = sum is gross"),
  taxRate: z.number().min(0).max(100).describe("Tax rate in percent"),
  comment: z.string().max(1000).optional().describe("Booking text"),
  isAsset: z.boolean().optional().describe("Asset that is depreciated"),
});

type VoucherPositionInput = z.infer<typeof voucherPositionSchema>;

const buildPosition = (p: VoucherPositionInput): Obj => {
  const net = p.net ?? true;
  return compact({
    objectName: "VoucherPos",
    mapAll: true,
    accountDatev: ref(p.accountDatevId, "AccountDatev"),
    taxRate: p.taxRate,
    net,
    sumNet: net ? p.sum : undefined,
    sumGross: net ? undefined : p.sum,
    comment: p.comment,
    isAsset: p.isAsset,
  });
};

const VOUCHER_FIELDS = [
  "voucherDate", "supplier", "supplierName", "description", "payDate", "status", "taxRule", "taxType", "creditDebit", "voucherType",
  "currency", "propertyForeignCurrencyDeadline", "propertyExchangeRate", "taxSet", "paymentDeadline", "deliveryDate", "deliveryDateUntil",
  "document", "costCentre",
];

async function getVoucher(client: SevdeskClient, voucherId: number): Promise<Obj> {
  const v = (await api(client, "GET", "/Voucher/{voucherId}", { path: { voucherId } }))?.objects?.[0];
  if (!v) throw new Error(`Voucher ${voucherId} not found`);
  if (v.enshrined) throw new Error(`Voucher ${voucherId} is enshrined (festgeschrieben) and cannot be changed`);
  if (String(v.status) === "1000") throw new Error(`Voucher ${voucherId} is paid; reset it to open/draft first`);
  return v;
}

function voucherPayload(v: Obj): Obj {
  const out: Obj = { id: Number(v.id), objectName: "Voucher", mapAll: true };
  for (const f of VOUCHER_FIELDS) {
    const val = v[f];
    if (val === undefined || val === null) continue;
    out[f] = typeof val === "object" && "objectName" in val ? { id: Number(val.id), objectName: val.objectName } : val;
  }
  return out;
}

const saveVoucher = (client: SevdeskClient, voucher: Obj, posSave?: Obj[], posDelete?: Obj[], filename?: string) =>
  api(client, "POST", "/Voucher/Factory/saveVoucher", {
    body: compact({
      voucher,
      voucherPosSave: posSave && posSave.length ? posSave : null,
      voucherPosDelete: posDelete && posDelete.length ? posDelete : null,
      filename,
    }),
  });

const headerShape = {
  voucherDate: dateOrTs.optional().describe("Voucher date"),
  supplierId: z.number().int().positive().optional().describe("Supplier/customer contact ID"),
  supplierName: z.string().max(500).optional().describe("Supplier name if there is no contact"),
  description: z.string().max(1000).optional().describe("Voucher number / description"),
  paymentDeadline: dateOrTs.optional().describe("Payment due date"),
  deliveryDate: dateOrTs.optional().describe("Delivery / service date"),
  deliveryDateUntil: dateOrTs.optional(),
  currency: z.string().length(3).optional().describe("ISO currency (default EUR)"),
};

export const voucherEditingTools = {
  create_voucher: {
    description:
      "Create a voucher (Beleg) with booking lines. Attach a receipt by passing the filename returned by upload_voucher_file. " +
      "Creates a draft (status 50) unless status=100 (open/unpaid).",
    inputSchema: z.object({
      creditDebit: z.enum(["C", "D"]).describe("C = expense (Ausgabe), D = revenue (Einnahme)"),
      ...headerShape,
      voucherDate: dateOrTs.describe("Voucher date"),
      taxRuleId: z
        .enum(["1", "2", "3", "4", "5", "8", "9", "10", "11", "12", "13", "14", "17", "18", "19", "20", "21"])
        .optional()
        .describe("Tax rule (default: 9 = vorsteuerabziehbare Aufwendungen for expenses, 1 = umsatzsteuerpflichtige Umsätze for revenue)"),
      voucherType: z.enum(["VOU", "RV"]).optional().describe("VOU = normal voucher (default), RV = recurring voucher"),
      status: z.enum(["50", "100"]).optional().describe("50 = draft (default), 100 = open/unpaid"),
      positions: z.array(voucherPositionSchema).min(1).max(200).describe("Booking lines"),
      filename: z.string().max(500).optional().describe("Internal filename from upload_voucher_file"),
    }),
    handler: async (client: SevdeskClient, p: Obj) => {
      const voucher = compact({
        objectName: "Voucher",
        mapAll: true,
        voucherDate: p.voucherDate,
        supplier: ref(p.supplierId, "Contact"),
        supplierName: p.supplierName,
        description: p.description,
        paymentDeadline: p.paymentDeadline,
        deliveryDate: p.deliveryDate ?? p.voucherDate,
        deliveryDateUntil: p.deliveryDateUntil,
        status: Number(p.status ?? 50),
        taxRule: ref(p.taxRuleId ?? (p.creditDebit === "C" ? 9 : 1), "TaxRule"),
        taxType: "default",
        creditDebit: p.creditDebit,
        voucherType: p.voucherType ?? "VOU",
        currency: p.currency ?? "EUR",
      });
      return saveVoucher(client, voucher, p.positions.map(buildPosition), undefined, p.filename);
    },
  },

  update_voucher: {
    description: "Change header data of a voucher that is not paid or enshrined. Only the given fields change.",
    inputSchema: z.object({
      voucherId: id("voucher"),
      ...headerShape,
      status: z.enum(["50", "100"]).optional().describe("50 = draft, 100 = open/unpaid"),
      taxRuleId: z.string().regex(/^\d{1,2}$/).optional().describe("Tax rule ID"),
    }),
    handler: async (client: SevdeskClient, p: Obj) => {
      await getVoucher(client, p.voucherId);
      const body = compact({
        voucherDate: p.voucherDate,
        supplier: ref(p.supplierId, "Contact"),
        supplierName: p.supplierName,
        description: p.description,
        paymentDeadline: p.paymentDeadline,
        deliveryDate: p.deliveryDate,
        deliveryDateUntil: p.deliveryDateUntil,
        currency: p.currency,
        status: p.status ? Number(p.status) : undefined,
        taxRule: ref(p.taxRuleId, "TaxRule"),
      });
      return api(client, "PUT", "/Voucher/{voucherId}", { path: { voucherId: p.voucherId }, body });
    },
  },

  add_voucher_positions: {
    description: "Add booking lines to a voucher that is not paid or enshrined",
    inputSchema: z.object({ voucherId: id("voucher"), positions: z.array(voucherPositionSchema).min(1).max(200) }),
    handler: async (client: SevdeskClient, p: { voucherId: number; positions: VoucherPositionInput[] }) => {
      const v = await getVoucher(client, p.voucherId);
      return saveVoucher(client, voucherPayload(v), p.positions.map(buildPosition));
    },
  },

  remove_voucher_positions: {
    description: "Remove booking lines from a voucher that is not paid or enshrined",
    inputSchema: z.object({ voucherId: id("voucher"), positionIds: z.array(z.number().int().positive()).min(1).max(200) }),
    handler: async (client: SevdeskClient, p: { voucherId: number; positionIds: number[] }) => {
      const v = await getVoucher(client, p.voucherId);
      const existing = await api(client, "GET", "/VoucherPos", { query: { "voucher[id]": p.voucherId, "voucher[objectName]": "Voucher", limit: 1000 } });
      const own = new Set((existing?.objects ?? []).map((x: Obj) => String(x.id)));
      const foreign = p.positionIds.filter((x) => !own.has(String(x)));
      if (foreign.length) throw new Error(`Positions ${foreign.join(", ")} do not belong to voucher ${p.voucherId}`);
      return saveVoucher(client, voucherPayload(v), [], p.positionIds.map((x) => ({ id: x, objectName: "VoucherPos" })));
    },
  },

  reset_voucher_to_draft: endpointTool({
    description: "Reset a voucher back to draft (not possible once enshrined)",
    inputSchema: z.object({ voucherId: id("voucher") }),
    method: "PUT",
    path: "/Voucher/{voucherId}/resetToDraft",
    build: (p) => ({ path: { voucherId: p.voucherId } }),
  }),

  reset_voucher_to_open: endpointTool({
    description: "Reset a paid voucher back to open (not possible once enshrined)",
    inputSchema: z.object({ voucherId: id("voucher") }),
    method: "PUT",
    path: "/Voucher/{voucherId}/resetToOpen",
    build: (p) => ({ path: { voucherId: p.voucherId } }),
  }),

  enshrine_voucher: endpointTool({
    description: "Enshrine (festschreiben) a voucher. IRREVERSIBLE.",
    inputSchema: z.object({ voucherId: id("voucher") }),
    method: "PUT",
    path: "/Voucher/{voucherId}/enshrine",
    build: (p) => ({ path: { voucherId: p.voucherId } }),
  }),
};
