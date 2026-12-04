import { z } from "zod";
import { civilDateSchema } from "./dates.js";
import type { FieldScope } from "./fields.js";

export const historyTypes = [
  "purchase",
  "shortage",
  "movement",
  "activity",
  "payment",
  "cash",
  "charge",
  "audit",
] as const;
export type HistoryType = (typeof historyTypes)[number];
export const personRoles = [
  "author",
  "executor",
  "buyer",
  "payer",
  "assignee",
  "holder",
  "any",
] as const;
export type PersonRole = (typeof personRoles)[number];
export const historyQuerySchema = z.object({
  activityScope: z.enum(["all", "money", "food", "house"]).optional(),
  moneyDirection: z.enum(["in", "out"]).optional(),
  recordId: z.string().trim().min(1).max(100).optional(),
  from: civilDateSchema.optional(),
  to: civilDateSchema.optional(),
  createdFrom: civilDateSchema.optional(),
  createdTo: civilDateSchema.optional(),
  q: z.string().max(300).optional(),
  type: z.array(z.enum(historyTypes)).optional(),
  categoryId: z.string().optional(),
  itemId: z.string().optional(),
  storeId: z.string().optional(),
  paymentMethodId: z.string().optional(),
  instrumentId: z.string().optional(),
  status: z.array(z.string()).optional(),
  personId: z.string().optional(),
  personRole: z.enum(personRoles).optional(),
  sort: z
    .enum(["occurredOn", "createdAt", "title", "amountCents"])
    .default("occurredOn"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(50),
  columns: z.array(z.string()).optional(),
  groupBy: z.string().optional(),
  customFilters: z
    .array(
      z.object({
        fieldId: z.string(),
        operator: z.string(),
        value: z
          .union([z.string(), z.number(), z.boolean(), z.null()])
          .optional(),
      }),
    )
    .default([]),
});
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export interface HistoryRow {
  id: string;
  type: HistoryType;
  title: string;
  reason: string | null;
  occurredOn: string | null;
  paidOn: string | null;
  createdAt: string;
  createdByMemberId: string | null;
  createdByName: string | null;
  personId: string | null;
  personName: string | null;
  personRole: PersonRole | null;
  payerMemberId: string | null;
  payerName: string | null;
  itemId: string | null;
  quantity: string | null;
  unitId: string | null;
  unitName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  storeId: string | null;
  storeName: string | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  instrumentId: string | null;
  instrumentName: string | null;
  amountCents: number | null;
  amountComplete: boolean;
  status: string | null;
  source: { id: string; path: string };
  fieldScope: FieldScope;
  fields: Record<string, unknown>;
}
export const historyViewConfigSchema = z.object({
  filters: historyQuerySchema.omit({ page: true, pageSize: true }).partial(),
  sort: z.string().optional(),
  direction: z.enum(["asc", "desc"]).optional(),
  columns: z.array(z.string()).optional(),
  groupBy: z.string().nullable().optional(),
});
export const reportViewConfigSchema = z.object({
  filters: historyQuerySchema.omit({ page: true, pageSize: true }).partial(),
  metric: z
    .enum([
      "spending",
      "cashflow",
      "unit_price",
      "consumption",
      "activities",
      "expected_actual",
    ])
    .optional(),
  groupBy: z.string().optional(),
  fieldId: z.string().optional(),
  visualization: z.enum(["table", "bar", "line"]).optional(),
});
export const viewInputSchema = z.discriminatedUnion("scope", [
  z.object({
    name: z.string().trim().min(1).max(100),
    scope: z.literal("history"),
    config: historyViewConfigSchema,
  }),
  z.object({
    name: z.string().trim().min(1).max(100),
    scope: z.literal("report"),
    config: reportViewConfigSchema,
  }),
]);
export type SavedView = z.infer<typeof viewInputSchema> & {
  id: string;
  memberId: string;
  createdAt: string;
  updatedAt: string;
};
export const reportQuerySchema = historyQuerySchema.extend({
  metric: z
    .enum([
      "spending",
      "cashflow",
      "unit_price",
      "consumption",
      "activities",
      "expected_actual",
    ])
    .default("spending"),
  groupBy: z
    .enum(["month", "category", "store", "item", "person", "unit", "custom"])
    .default("month"),
  fieldId: z.string().optional(),
  visualization: z.enum(["table", "bar", "line"]).default("table"),
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;
export interface ReportGroup {
  key: string;
  label: string;
  value: number | null;
  expectedCents?: number | null;
  actualCents?: number | null;
  unit: "cents" | "base_quantity" | "unit_price" | "count";
  unitId?: string | null;
  unitName?: string | null;
  count: number;
  incomplete: boolean;
  recordIds: string[];
}
export interface ReportResponse {
  metric: ReportQuery["metric"];
  groups: ReportGroup[];
  rows: HistoryRow[];
}
