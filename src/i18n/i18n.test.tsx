// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import i18n, {
  changeAppLanguage,
  getAppLanguage,
  getAppLocale,
  isAppLanguage,
  localeResources,
  LANGUAGE_STORAGE_KEY,
  readSavedLanguage,
  SUPPORTED_LANGUAGES,
} from "./index";
import { localizedErrorMessage } from "./errors";
import { formatCurrency, formatDate, formatQuantity } from "../lib/format";
import { api } from "../lib/api";

const coreNamespaces = ["common", "errors", "mobile", "settings", "setup", "updates"];
const finalNamespaces = [
  ...coreNamespaces,
  "home",
  "pantry",
  "tasks",
  "finance",
  "agenda",
  "insights",
  "receipts",
  "chat",
].sort();

afterEach(async () => {
  localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  await changeAppLanguage("pt-BR");
  vi.unstubAllGlobals();
});

describe("language preference", () => {
  it("defaults existing installations to Brazilian Portuguese", () => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    expect(readSavedLanguage()).toBe("pt-BR");
  });

  it("restores only a supported language from local storage", () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "en");
    expect(readSavedLanguage()).toBe("en");
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "fr");
    expect(readSavedLanguage()).toBe("pt-BR");
    expect(isAppLanguage("en")).toBe(true);
    expect(isAppLanguage("fr")).toBe(false);
  });

  it("switches language and persists it without account state", async () => {
    await changeAppLanguage("en");
    expect(getAppLanguage()).toBe("en");
    expect(getAppLocale()).toBe("en-US");
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("en");
    await changeAppLanguage("pt-BR");
    expect(getAppLocale()).toBe("pt-BR");
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("pt-BR");
  });

  it("updates the mounted language panel and selected button after a language change", async () => {
    await changeAppLanguage("pt-BR");
    render(<LanguageSwitcher />);
    const trigger = screen.getByRole("button", { name: "Idioma" });
    const panelId = trigger.getAttribute("aria-controls");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)?.hasAttribute("hidden")).toBe(true);
    fireEvent.click(trigger);
    const portuguese = screen.getByRole("button", { name: "Português (Brasil)" });
    const english = screen.getByRole("button", { name: "English" });
    expect(portuguese.getAttribute("aria-pressed")).toBe("true");
    expect(english.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(english);
    const englishTrigger = await screen.findByRole("button", { name: "Language" });
    expect(englishTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("en");
  });
});

describe("translation resources", () => {
  it("has matching keys for every loaded namespace", () => {
    expect(Object.keys(localeResources)).toEqual([...SUPPORTED_LANGUAGES].sort());
    const en = i18n.store.data.en as Record<string, Record<string, string>>;
    const ptBR = i18n.store.data["pt-BR"] as Record<string, Record<string, string>>;
    expect(Object.keys(localeResources)).toEqual([...SUPPORTED_LANGUAGES].sort());
    const loadedNamespaces = Object.keys(localeResources.en).sort();
    expect(loadedNamespaces).toEqual(Object.keys(localeResources["pt-BR"]).sort());
    expect(Object.keys(localeResources.en.chat).sort()).toEqual(Object.keys(localeResources["pt-BR"].chat).sort());
    expect(loadedNamespaces).toEqual(finalNamespaces);
    for (const namespace of loadedNamespaces) {
      expect(Object.keys(en[namespace] ?? {}).sort()).toEqual(
        Object.keys(ptBR[namespace] ?? {}).sort(),
      );
      for (const [key, value] of Object.entries(en[namespace] ?? {})) {
        const portugueseValue = ptBR[namespace]?.[key];
        expect(value.trim(), `en/${namespace}:${key}`).not.toBe("");
        expect(portugueseValue?.trim(), `pt-BR/${namespace}:${key}`).toBeTruthy();
        const placeholders = (text: string) =>
          [...text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)]
            .map((match) => match[1])
            .sort();
        expect(placeholders(value), `en/${namespace}:${key}`).toEqual(
          placeholders(portugueseValue ?? ""),
        );
      }
    }
  });

  it("localizes native plugin failures by stable code in both languages", async () => {
    const nativeErrors = [
      ["invalid_pairing", "pairing code"],
      ["pairing_failed", "Pairing failed"],
      ["pairing_unavailable", "Could not reach the computer"],
      ["network_unavailable", "Could not reach the computer"],
      ["discovery_busy", "already running"],
      ["discovery_failed", "Could not search"],
      ["invalid_path", "We could not complete"],
      ["cancelled", "cancelled"],
      ["update_network_or_integrity_error", "Could not download"],
      ["update_metadata_error", "Could not verify"],
    ];
    await changeAppLanguage("en");
    for (const [code, englishCopy] of nativeErrors) {
      const message = localizedErrorMessage({ code, message: "private native message" });
      expect(message, code).toContain(englishCopy);
      expect(message, code).not.toContain("private native message");
    }
    await changeAppLanguage("pt-BR");
    expect(localizedErrorMessage({ code: "invalid_pairing" })).toBe(
      i18n.t("errors.invalidPairing", { ns: "errors" }),
    );
  });

  it.each([
    ["/api/tasks/complete", "task_cancelled", "This task was cancelled"],
    ["/api/finance/charges/charge/installments", "invalid_installment", "Some information is invalid"],
  ])("localizes %s API failures without displaying server copy", async (path, code, expected) => {
    await changeAppLanguage("en");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code, message: "Erro interno em português" } }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    let caught: unknown;
    try {
      await api(path, { method: "POST", body: {} });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain(expected);
    expect((caught as Error).message).not.toContain("Erro interno em português");
    expect(caught).toMatchObject({ code });
  });

  it("uses a localized generic fallback for unknown API error codes", async () => {
    await changeAppLanguage("en");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code: "future_unknown_code", message: "Raw server detail" } }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    let caught: unknown;
    try {
      await api("/api/tasks", { method: "POST", body: {} });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).message).toBe("We could not complete this action. Please try again.");
    expect((caught as Error).message).not.toContain("Raw server detail");
  });

  it("formats dates, quantities, and BRL amounts for the active locale", async () => {
    await changeAppLanguage("en");
    expect(formatQuantity("1234.5")).toBe("1,234.5");
    expect(formatCurrency(1234.5)).toMatch(/1,234\.50/);
    const englishDate = formatDate("2025-02-03");
    await changeAppLanguage("pt-BR");
    expect(formatQuantity("1234.5")).toBe("1.234,5");
    expect(formatCurrency(1234.5)).toMatch(/1\.234,50/);
    expect(formatDate("2025-02-03")).not.toBe(englishDate);
  });
});
