import { z } from "zod";

const id = z.string().trim().min(1).max(100);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const recordKindSchema = z.enum(["item", "shortage", "shopping", "purchase", "task", "charge", "payment"]);
export const recordsSearchQuerySchema = z.object({
  query: z.string().trim().max(200).optional(),
  kind: recordKindSchema.optional(),
  tag: id.optional(),
  memberId: id.optional(),
  status: z.string().trim().min(1).max(40).optional(),
  from: date.optional(),
  to: date.optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
}).refine(v => !v.from || !v.to || v.from <= v.to, "Período inválido");
export const recordGetParamsSchema = z.object({ kind: recordKindSchema, id });
export const recordsSearchResultSchema = z.object({
  records: z.array(z.object({ id, kind: recordKindSchema, title: z.string(), status: z.string().nullable(), date: z.string().nullable(), memberId: z.string().nullable() })),
  total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(),
});
export const recordDetailResultSchema = z.object({ record: z.record(z.string(), z.unknown()), items: z.array(z.record(z.string(), z.unknown())).optional() });
export type RecordKind = z.infer<typeof recordKindSchema>;
export type RecordsSearchQuery = z.infer<typeof recordsSearchQuerySchema>;
