import { z } from "zod";
import { civilDateSchema } from "./dates.js";

export const competenceSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const financeKindSchema = z.enum(["bill", "expense", "invoice"]);
export const chargeStatusSchema = z.enum(["open", "partial", "paid", "waived"]);
export const chargeSeriesInput = z.object({
  title: z.string().trim().min(1).max(160), kind: z.enum(["bill", "invoice"]),
  categoryId: z.string().nullable().optional(), periodicityMonths: z.number().int().min(1).max(120),
  startsOn: civilDateSchema, endsOn: civilDateSchema.nullable().optional(), pausedAt: civilDateSchema.nullable().optional(),
  dueDay: z.number().int().min(1).max(31), dueOffsetMonths: z.number().int().min(-24).max(24).default(0),
  expectedCents: z.number().int().nonnegative().nullable().optional(), alertDays: z.number().int().min(0).max(365).default(3),
  assignedMemberId: z.string().nullable().optional(), instrumentId: z.string().nullable().optional(),
}).superRefine((x,ctx)=>{if(x.endsOn&&x.endsOn<x.startsOn)ctx.addIssue({code:"custom",path:["endsOn"],message:"O fim precisa ser igual ou posterior ao início."});if(x.pausedAt&&x.pausedAt<x.startsOn)ctx.addIssue({code:"custom",path:["pausedAt"],message:"A pausa precisa ser igual ou posterior ao início."});});
export const chargeInput = z.object({ title: z.string().trim().min(1).max(160), kind: z.enum(["bill", "expense", "invoice"]), seriesId: z.string().nullable().optional(), competence: competenceSchema, dueOn: civilDateSchema, expectedCents: z.number().int().nonnegative().nullable().optional(), billedCents: z.number().int().nonnegative().nullable().optional(), alertDays: z.number().int().min(0).max(365).default(3), categoryId: z.string().nullable().optional(), assignedMemberId: z.string().nullable().optional(), instrumentId: z.string().nullable().optional() });
export const chargePatchInput = chargeInput.partial().extend({ reason: z.string().trim().max(500).optional() }).refine(x => Object.keys(x).some(k => k !== "reason"));
export const paymentInput = z.object({ amountCents: z.number().int().nonnegative(), occurredOn: civilDateSchema, payerMemberId: z.string().nullable().optional(), paymentMethodId: z.string().nullable().optional(), instrumentId: z.string().nullable().optional(), paymentMode: z.enum(["direct", "invoice"]).nullable().optional(), reason: z.string().trim().max(500).optional() });
export const cashEntryInput = z.object({ direction: z.enum(["in", "out"]), title: z.string().trim().min(1).max(160), amountCents: z.number().int().positive(), occurredOn: civilDateSchema, memberId: z.string().nullable().optional(), categoryId: z.string().nullable().optional(), paymentMethodId: z.string().nullable().optional() });
export type CashEntryInput = z.infer<typeof cashEntryInput>;
export interface CashEntryDto extends CashEntryInput { id: string; memberId: string | null; categoryId: string | null; paymentMethodId: string | null; createdAt: string; createdByMemberId: string; voidedAt: string | null; voidedByMemberId: string | null; voidReason: string | null }
export interface FinancePeriodSummary { month: string; paidCents: number; receivedCents: number }
export type PaymentInput = z.infer<typeof paymentInput>;
export const invoiceLineInput = z.object({ kind: z.enum(["charge", "external"]), description: z.string().trim().min(1).max(500), amountCents: z.number().int(), categoryId: z.string().nullable().optional(), reason: z.string().trim().max(500).optional() });
export interface ChargeSeriesDto { id:string; title:string; kind:"bill"|"invoice"; categoryId:string|null; periodicityMonths:number; startsOn:string; endsOn:string|null; pausedAt:string|null; dueDay:number; dueOffsetMonths:number; expectedCents:number|null; alertDays:number; assignedMemberId:string|null; instrumentId:string|null; createdAt:string; createdByMemberId:string }
export interface ChargeDto { id:string; title:string; kind:"bill"|"expense"|"invoice"; seriesId:string|null; competence:string; dueOn:string; expectedCents:number|null; billedCents:number|null; paidCents:number; status:"open"|"partial"|"paid"|"waived"; overdue:boolean; alertDays:number; categoryId:string|null; assignedMemberId:string|null; instrumentId:string|null; createdAt:string; createdByMemberId:string }
export interface PaymentDto { id:string; chargeId:string; amountCents:number; occurredOn:string; payerMemberId:string|null; paymentMethodId:string|null; instrumentId:string|null; paymentMode:"direct"|"invoice"|null; createdAt:string; createdByMemberId:string; voidedAt:string|null }
export interface InvoiceLineDto { id:string; chargeId:string; purchaseId:string|null; kind:"purchase"|"charge"|"external"; description:string; amountCents:number; categoryId:string|null; installmentNumber:number|null; installmentCount:number|null; createdAt:string; createdByMemberId:string; voidedAt:string|null }
