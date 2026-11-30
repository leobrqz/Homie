// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskCancelForm } from "./TaskCancelForm";

afterEach(cleanup);

describe("TaskCancelForm", () => {
  it("submits with an empty optional reason", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<TaskCancelForm title="Varrer a sala" busy={false} onConfirm={onConfirm} onBack={vi.fn()} />);

    const reason = screen.getByRole("textbox", { name: "Motivo do cancelamento (opcional)" });
    expect((reason as HTMLTextAreaElement).required).toBe(false);
    await user.click(screen.getByRole("button", { name: "Confirmar cancelamento" }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("preserves a supplied reason after trimming outer whitespace", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<TaskCancelForm title="Chamar técnico" busy={false} onConfirm={onConfirm} onBack={vi.fn()} />);

    await user.type(screen.getByRole("textbox", { name: "Motivo do cancelamento (opcional)" }), "  Já foi resolvido  ");
    await user.click(screen.getByRole("button", { name: "Confirmar cancelamento" }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("Já foi resolvido");
  });
});
