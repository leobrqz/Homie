import { getAppLanguage } from "../../i18n";

export function parseCashAmountCents(value: string, language = getAppLanguage()): number | null {
  const input = value.trim();
  const pt = language === "pt-BR";
  const group = pt ? "\\." : ",";
  const decimal = pt ? "," : "\\.";
  const pattern = new RegExp(`^(?:\\d+|\\d{1,3}(?:${group}\\d{3})+)(?:${decimal}\\d{1,2})?$`);
  if (!pattern.test(input)) return null;
  const [whole, fraction = ""] = input.split(pt ? "," : ".");
  const digits = whole.replace(pt ? /\./g : /,/g, "");
  const cents = Number(digits) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
