import { getAppLocale } from "../i18n";

export const formatDate = (
  value: string | Date,
  options?: Intl.DateTimeFormatOptions,
  timezone?: string,
) => {
  const civilDate =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return new Intl.DateTimeFormat(getAppLocale(), {
    dateStyle: "medium",
    ...options,
    ...(civilDate || timezone
      ? { timeZone: civilDate ? "UTC" : timezone }
      : {}),
  }).format(new Date(civilDate ? `${value}T00:00:00.000Z` : value));
};

export const formatCurrency = (value: number) =>
  new Intl.NumberFormat(getAppLocale(), { style: "currency", currency: "BRL" }).format(
    value,
  );

export const formatQuantity = (value: string | null | undefined) =>
  value == null
    ? ""
    : new Intl.NumberFormat(getAppLocale(), {
        maximumFractionDigits: 6,
        useGrouping: true,
      }).format(Number(value));

export const todayInTimezone = (timezone = "America/Sao_Paulo") => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
};
