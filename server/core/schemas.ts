import { z } from "zod";
import { ApiError } from "./errors.js";

const validTimezone = (value: string) => {
  try {
    new Intl.DateTimeFormat("pt-BR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const setupSchema = z.object({
  householdName: z.string().trim().min(1).max(100),
  memberName: z.string().trim().min(1).max(100),
  timezone: z.string().refine(validTimezone).optional(),
  locale: z.enum(["pt-BR", "en"]).optional(),
});
export const memberCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
});
export const memberPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    archived: z.boolean().optional(),
  })
  .refine((x) => x.name !== undefined || x.archived !== undefined);
export const catalogSchema = z.object({
  kind: z.enum([
    "category",
    "tag",
    "unit",
    "location",
    "store",
    "payment_method",
    "payment_instrument",
  ]),
  name: z.string().trim().min(1).max(120),
  holderMemberId: z.string().nullable().optional(),
  last4: z
    .string()
    .regex(/^\d{4}$/)
    .nullable()
    .optional(),
  paymentMode: z.enum(["direct", "invoice"]).nullable().optional(),
});
export const catalogPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    archived: z.boolean().optional(),
    holderMemberId: z.string().nullable().optional(),
    last4: z
      .string()
      .regex(/^\d{4}$/)
      .nullable()
      .optional(),
    paymentMode: z.enum(["direct", "invoice"]).nullable().optional(),
  })
  .refine((x) => Object.keys(x).length > 0);
export const householdPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    timezone: z.string().refine(validTimezone).optional(),
  })
  .refine((x) => Object.keys(x).length > 0);

export function validate<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new ApiError(
      400,
      "validation_error",
      "Confira os campos informados.",
    );
  return result.data;
}
