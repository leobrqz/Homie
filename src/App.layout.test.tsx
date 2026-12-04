// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseholdContext } from "../shared/core";
import { LocalAppLayout } from "./App";

vi.mock("./features/local-context/hooks", () => ({
  useLocalContext: () => ({
    data: {
      setupRequired: false,
      context: {
        householdId: "house-1",
        householdName: "Casa teste",
        timezone: "America/Sao_Paulo",
        memberId: "member-1",
        memberName: "Ana",
      },
    },
    isLoading: false,
  }),
  useMembers: () => ({
    data: [
      { id: "member-1", name: "Ana", archivedAt: null },
      { id: "member-2", name: "Beatriz", archivedAt: null },
    ],
  }),
}));

const context: HouseholdContext = {
  householdId: "house-1",
  householdName: "Casa teste",
  timezone: "America/Sao_Paulo",
  memberId: "member-1",
  memberName: "Ana",
};

let mobileViewport = false;

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<LocalAppLayout context={context} />}>
            <Route path="/" element={<div>Conteúdo da página</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("LocalAppLayout navigation rail", () => {
  beforeEach(() => {
    mobileViewport = false;
    vi.stubGlobal("matchMedia", vi.fn().mockImplementation(() => ({
      matches: mobileViewport,
      media: "(max-width: 650px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("collapses the desktop rail with a labeled control while keeping nav names accessible", async () => {
    const user = userEvent.setup();
    setup();

    const sidebar = document.querySelector(".sidebar");
    expect(sidebar?.classList.contains("sidebar-collapsed")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Recolher menu lateral" }));
    expect(sidebar?.classList.contains("sidebar-collapsed")).toBe(true);
    expect(screen.getByRole("button", { name: "Expandir menu lateral" }).getAttribute("aria-expanded")).toBe("false");
    const overviewLink = screen.getByRole("link", { name: "Visão geral" });
    const assistantLink = screen.getByRole("link", { name: "Assistente" });
    const navigationLinks = Array.from(document.querySelectorAll("#primary-navigation a"));
    expect(navigationLinks.indexOf(assistantLink)).toBe(navigationLinks.indexOf(overviewLink) + 1);
    expect(screen.getByRole("link", { name: "Configurações" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Idioma" })).toBeNull();
    expect(sidebar?.classList.contains("sidebar-collapsed")).toBe(true);
    expect(overviewLink).toBeTruthy();
    expect(screen.getByRole("group", { name: "Casa: Casa teste" })).toBeTruthy();
    expect(document.querySelector(".house-switch")?.getAttribute("title")).toBe("Casa teste");
    expect(document.querySelector(".house-abbreviation")?.textContent).toBe("CT");
    expect(screen.queryByRole("combobox", { name: "Morador responsável pelas próximas ações" })).toBeNull();
    const memberTrigger = screen.getByRole("button", { name: "Morador responsável: Ana" });
    expect(memberTrigger.getAttribute("aria-expanded")).toBe("false");
    await user.hover(memberTrigger);
    const memberTooltip = await waitFor(() => {
      const tooltip = document.querySelector(".sidebar-tooltip");
      expect(tooltip?.textContent).toBe("Morador responsável: Ana");
      return tooltip;
    });
    expect(memberTooltip?.getAttribute("aria-hidden")).toBe("true");
    expect(memberTrigger.getAttribute("aria-label")).toBe("Morador responsável: Ana");
    await user.unhover(memberTrigger);
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();
    fireEvent.focus(memberTrigger);
    expect((await waitFor(() => document.querySelector(".sidebar-tooltip")))?.textContent).toBe("Morador responsável: Ana");
    fireEvent.blur(memberTrigger);
    expect(document.querySelector(".sidebar-tooltip")).toBeNull();
    await user.click(memberTrigger);
    const memberDialog = screen.getByRole("dialog", { name: "Morador responsável" });
    const memberSelect = screen.getByRole("combobox", { name: "Morador responsável pelas próximas ações" }) as HTMLSelectElement;
    expect(memberSelect.value).toBe("member-1");
    await user.selectOptions(memberSelect, "member-2");
    expect(memberDialog.isConnected).toBe(false);
    expect(screen.getByRole("button", { name: "Morador responsável: Beatriz" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Morador responsável: Beatriz" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Morador responsável" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Morador responsável: Beatriz" }));
    const activeMemberTrigger = screen.getByRole("button", { name: "Morador responsável: Beatriz" });
    fireEvent.blur(activeMemberTrigger);
    fireEvent.pointerLeave(activeMemberTrigger);
    await user.hover(overviewLink);
    const visualTooltip = await waitFor(() => {
      const tooltip = Array.from(document.querySelectorAll(".sidebar-tooltip"))
        .find((candidate) => candidate.textContent === "Visão geral");
      expect(tooltip).toBeTruthy();
      return tooltip;
    });
    expect(visualTooltip?.getAttribute("aria-hidden")).toBe("true");
    expect(overviewLink.getAttribute("aria-describedby")).toBeNull();
    await user.unhover(overviewLink);
    expect(Array.from(document.querySelectorAll(".sidebar-tooltip"))
      .some((candidate) => candidate.textContent === "Visão geral")).toBe(false);

    fireEvent.focus(overviewLink);
    expect((await waitFor(() => Array.from(document.querySelectorAll(".sidebar-tooltip"))
      .find((candidate) => candidate.textContent === "Visão geral")))?.textContent).toBe("Visão geral");
    fireEvent.blur(overviewLink);
    expect(Array.from(document.querySelectorAll(".sidebar-tooltip"))
      .some((candidate) => candidate.textContent === "Visão geral")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Expandir menu lateral" }));
    expect(sidebar?.classList.contains("sidebar-collapsed")).toBe(false);
    expect(screen.getByRole("button", { name: "Recolher menu lateral" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the mobile drawer navigation and close-on-navigation behavior", async () => {
    mobileViewport = true;
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole("button", { name: "Menu" }));
    const sidebar = document.querySelector(".sidebar");
    expect(sidebar?.classList.contains("sidebar-open")).toBe(true);
    expect(screen.queryByRole("button", { name: "Recolher menu lateral" })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Visão geral" }));
    expect(sidebar?.classList.contains("sidebar-open")).toBe(false);
  });

  it("returns focus to the footer menu button when Escape closes the mobile menu", async () => {
    mobileViewport = true;
    const user = userEvent.setup();
    setup();
    const footerMenu = screen.getByRole("button", { name: "Menu" });
    await user.click(footerMenu);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(footerMenu));
  });
});
