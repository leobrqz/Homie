// @vitest-environment jsdom
import "../../i18n";
import i18next from "../../i18n";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HistoryReason } from "./HistoryReason";

afterEach(async () => { cleanup(); await i18next.changeLanguage("pt-BR"); });

describe("HistoryReason", () => {
  it("shows the supplied audit reason", () => {
    const { container } = render(<HistoryReason reason="A tarefa foi substituída" />);
    expect(container.textContent).toBe("Motivo: A tarefa foi substituída");
  });

  it("translates the label when the app language changes", async () => {
    await i18next.changeLanguage("en");
    render(<HistoryReason reason="Replaced" />);
    expect(screen.getByText("Reason:")).toBeTruthy();
  });

  it.each([null, "", "   "])("renders nothing for an absent reason (%s)", (reason) => {
    const { container } = render(<HistoryReason reason={reason} />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByText(/Motivo:/)).toBeNull();
  });
});
