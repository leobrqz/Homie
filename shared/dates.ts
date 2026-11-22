import { z } from "zod";

/** A calendar date without a time component, validated independently of locale. */
export const civilDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month! - 1 &&
      date.getUTCDate() === day
    );
  }, "Informe uma data válida.");

export type CivilDate = z.infer<typeof civilDateSchema>;

export function todayInTimezone(timezone: string, now = new Date()): CivilDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = `${parts.find((part) => part.type === "year")!.value}-${parts.find((part) => part.type === "month")!.value}-${parts.find((part) => part.type === "day")!.value}`;
  return civilDateSchema.parse(value);
}

export function addDays(date: CivilDate | string, amount: number): CivilDate {
  const parsed = civilDateSchema.parse(date);
  if (!Number.isInteger(amount))
    throw new RangeError("amount must be an integer");
  const [year, month, day] = parsed.split("-").map(Number);
  const result = new Date(Date.UTC(year!, month! - 1, day! + amount));
  return civilDateSchema.parse(result.toISOString().slice(0, 10));
}

export function addMonths(
  date: CivilDate | string,
  amount: number,
  dueDay?: number,
): CivilDate {
  const parsed = civilDateSchema.parse(date);
  if (!Number.isInteger(amount))
    throw new RangeError("amount must be an integer");
  const [year, month, originalDay] = parsed.split("-").map(Number);
  const targetMonth = new Date(Date.UTC(year!, month! - 1 + amount, 1));
  const lastDay = new Date(
    Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const day = Math.min(dueDay ?? originalDay!, lastDay);
  return civilDateSchema.parse(
    `${targetMonth.getUTCFullYear().toString().padStart(4, "0")}-${(targetMonth.getUTCMonth() + 1).toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`,
  );
}
