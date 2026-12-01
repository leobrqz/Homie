// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeAppLanguage } from "../../i18n";
import { LocalSetup } from "./LocalSetup";

vi.mock("../../lib/api", () => ({
  api: vi.fn(),
  setActiveMemberId: vi.fn(),
}));

function renderSetup() {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <LocalSetup />
    </QueryClientProvider>,
  );
}

afterEach(async () => {
  cleanup();
  await changeAppLanguage("pt-BR");
});

describe("LocalSetup localization", () => {
  it("shows translated title, labels, hints, and action in English", async () => {
    await changeAppLanguage("en");
    renderSetup();

    expect(screen.getByRole("heading", { name: "Set up home" })).toBeTruthy();
    expect(screen.getByLabelText("Household name")).toHaveProperty(
      "placeholder",
      "E.g.: Maple House",
    );
    expect(screen.getByLabelText("First resident's name")).toHaveProperty(
      "placeholder",
      "The name people use for this person",
    );
    expect(screen.getByRole("button", { name: "Create home" })).toBeTruthy();
    expect(screen.queryByText("Nome da casa")).toBeNull();
    expect(screen.queryByText("Nome do primeiro morador")).toBeNull();
  });

  it("keeps the Brazilian Portuguese setup copy available", async () => {
    await changeAppLanguage("pt-BR");
    renderSetup();

    expect(screen.getByLabelText("Nome da casa")).toHaveProperty(
      "placeholder",
      "Ex.: Casa da Vila",
    );
    expect(screen.getByLabelText("Nome do primeiro morador")).toHaveProperty(
      "placeholder",
      "Como as pessoas chamam essa pessoa",
    );
    expect(screen.getByRole("button", { name: "Criar casa" })).toBeTruthy();
  });
});
