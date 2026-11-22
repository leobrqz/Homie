import { z } from "zod";
import { civilDateSchema } from "./dates.js";

export const fieldScopeSchema = z.enum(["item", "purchase", "task", "charge"]);
export const fieldKindSchema = z.enum(["text", "number", "date", "select", "boolean"]);
export type FieldScope = z.infer<typeof fieldScopeSchema>;
export type FieldKind = z.infer<typeof fieldKindSchema>;
export type CustomFieldValue = string | number | boolean | null;

export interface CustomFieldOption {
  id: string;
  label: string;
  archivedAt: string | null;
}

export interface CustomFieldDefinition {
  id: string;
  scope: FieldScope;
  label: string;
  kind: FieldKind;
  archivedAt: string | null;
  options: CustomFieldOption[];
}

export const fieldValueSchema = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
export const fieldDefinitionInput = z.object({
  scope: fieldScopeSchema,
  label: z.string().trim().min(1).max(120),
  kind: fieldKindSchema,
});
export const fieldPatchInput = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  archived: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);
export const fieldOptionInput = z.object({ label: z.string().trim().min(1).max(120) });

export function validateFieldValue(kind: FieldKind, value: unknown, activeOptionIds: ReadonlySet<string> = new Set()): boolean {
  if (value === null) return true;
  switch (kind) {
    case "text": return typeof value === "string" && value.length <= 4000;
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "date": return civilDateSchema.safeParse(value).success;
    case "boolean": return typeof value === "boolean";
    case "select": return typeof value === "string" && activeOptionIds.has(value);
  }
}

export const fieldFilterOperators: Record<FieldKind, readonly string[]> = {
  text: ["equals", "contains", "is_empty", "is_not_empty"],
  number: ["equals", "greater_than", "less_than", "is_empty", "is_not_empty"],
  date: ["equals", "before", "after", "is_empty", "is_not_empty"],
  select: ["equals", "is_empty", "is_not_empty"],
  boolean: ["equals", "is_empty", "is_not_empty"],
};
export const fieldGroupable: Record<FieldKind, boolean> = {
  text: true, number: false, date: true, select: true, boolean: true,
};
