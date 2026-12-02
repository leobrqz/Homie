import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import enCommon from "./locales/en/common.json";
import ptBRCommon from "./locales/pt-BR/common.json";
import enErrors from "./locales/en/errors.json";
import ptBRErrors from "./locales/pt-BR/errors.json";
import enUpdates from "./locales/en/updates.json";
import ptBRUpdates from "./locales/pt-BR/updates.json";
import enSettings from "./locales/en/settings.json";
import ptBRSettings from "./locales/pt-BR/settings.json";
import enMobile from "./locales/en/mobile.json";
import ptBRMobile from "./locales/pt-BR/mobile.json";
import enSetup from "./locales/en/setup.json";
import ptBRSetup from "./locales/pt-BR/setup.json";
import enHome from "./locales/en/home.json";
import ptBRHome from "./locales/pt-BR/home.json";
import enPantry from "./locales/en/pantry.json";
import ptBRPantry from "./locales/pt-BR/pantry.json";
import enTasks from "./locales/en/tasks.json";
import ptBRTasks from "./locales/pt-BR/tasks.json";
import enFinance from "./locales/en/finance.json";
import ptBRFinance from "./locales/pt-BR/finance.json";
import enAgenda from "./locales/en/agenda.json";
import ptBRAgenda from "./locales/pt-BR/agenda.json";
import enInsights from "./locales/en/insights.json";
import ptBRInsights from "./locales/pt-BR/insights.json";
import enReceipts from "./locales/en/receipts.json";
import ptBRReceipts from "./locales/pt-BR/receipts.json";
import enChat from "./locales/en/chat.json";
import ptBRChat from "./locales/pt-BR/chat.json";

export const LANGUAGE_STORAGE_KEY = "ourhome.language";
export const SUPPORTED_LANGUAGES = ["pt-BR", "en"] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export function isAppLanguage(value: string | null | undefined): value is AppLanguage {
  return value === "en" || value === "pt-BR";
}

export function readSavedLanguage(): AppLanguage {
  try {
    const saved = globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    return isAppLanguage(saved) ? saved : "pt-BR";
  } catch {
    return "pt-BR";
  }
}

export const localeResources = {
  en: { common: enCommon, errors: enErrors, updates: enUpdates, settings: enSettings, mobile: enMobile, setup: enSetup, home: enHome, pantry: enPantry, tasks: enTasks, finance: enFinance, agenda: enAgenda, insights: enInsights, receipts: enReceipts, chat: enChat },
  "pt-BR": { common: ptBRCommon, errors: ptBRErrors, updates: ptBRUpdates, settings: ptBRSettings, mobile: ptBRMobile, setup: ptBRSetup, home: ptBRHome, pantry: ptBRPantry, tasks: ptBRTasks, finance: ptBRFinance, agenda: ptBRAgenda, insights: ptBRInsights, receipts: ptBRReceipts, chat: ptBRChat },
};

void i18next.use(initReactI18next).init({
  resources: localeResources,
  lng: readSavedLanguage(),
  fallbackLng: "pt-BR",
  supportedLngs: [...SUPPORTED_LANGUAGES],
  defaultNS: "common",
  ns: ["common", "errors", "updates", "settings", "mobile", "setup", "home", "pantry", "tasks", "finance", "agenda", "insights", "receipts", "chat"],
  interpolation: { escapeValue: false },
  keySeparator: false,
  returnEmptyString: false,
  initAsync: false,
});

i18next.on("languageChanged", (language) => {
  if (!isAppLanguage(language)) return;
  try {
    globalThis.localStorage?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Storage can be unavailable in privacy-restricted browser contexts.
  }
});

export function changeAppLanguage(language: AppLanguage): Promise<unknown> {
  return i18next.changeLanguage(language);
}

export function getAppLanguage(): AppLanguage {
  return isAppLanguage(i18next.resolvedLanguage) ? i18next.resolvedLanguage : "pt-BR";
}

export function getAppLocale(): string {
  return getAppLanguage() === "en" ? "en-US" : "pt-BR";
}

export function tr(
  key: string,
  namespace = "common",
  options: Record<string, unknown> = {},
): string {
  return i18next.t(key, { ns: namespace, ...options });
}

export default i18next;
