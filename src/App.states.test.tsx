// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeAppLanguage } from "./i18n";
import { ConnectedApp } from "./App";

const hooks = vi.hoisted(() => ({
  useLocalContext: vi.fn(),
  useMembers: vi.fn(),
}));

vi.mock("./features/local-context/hooks", () => hooks);

function renderConnectedApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ConnectedApp />
    </QueryClientProvider>,
  );
}

describe("ConnectedApp language access without navigation", () => {
  beforeEach(() => {
    hooks.useLocalContext.mockReset();
    hooks.useMembers.mockReset();
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    await changeAppLanguage("pt-BR");
  });

  it("keeps language access in the loading footer", () => {
    hooks.useLocalContext.mockReturnValue({ data: undefined, isLoading: true, error: null });
    renderConnectedApp();

    expect(screen.getByRole("status").textContent).toContain("OurHome");
    const boot = document.querySelector(".boot");
    expect(boot?.lastElementChild?.classList.contains("language-panel")).toBe(true);
    expect(screen.getByRole("button", { name: "Idioma" })).toBeTruthy();
  });

  it("keeps language access in the house-open error card", () => {
    hooks.useLocalContext.mockReturnValue({ data: undefined, isLoading: false, error: new Error("offline") });
    renderConnectedApp();

    expect(screen.getByRole("heading", { name: "Não foi possível abrir a casa" })).toBeTruthy();
    expect(document.querySelector(".setup-card > .language-panel")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Idioma" })).toBeTruthy();
  });
});
