import { getAppLocale } from "../../i18n";

export function formatReceiptSize(bytes: number, locale = getAppLocale()): string {
  const isKilobytes = bytes < 1024 * 1024;
  const amount = isKilobytes ? Math.max(1, bytes / 1024) : bytes / (1024 * 1024);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: isKilobytes ? "kilobyte" : "megabyte",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(amount);
}
