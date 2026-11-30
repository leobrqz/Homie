// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HistoryReason } from "./HistoryReason";

afterEach(cleanup);

describe("HistoryReason", () => {
  it("shows the supplied audit reason", () => {
    const { container } = render(
      <HistoryReason reason="A tarefa foi substituída" />,
    );

    expect(container.textContent).toBe("Motivo: A tarefa foi substituída");
  });

  it.each([null, "", "   "])("renders nothing for an absent reason (%s)", (reason) => {
    const { container } = render(<HistoryReason reason={reason} />);

    expect(container.innerHTML).toBe("");
    expect(screen.queryByText(/Motivo:/)).toBeNull();
  });
});
