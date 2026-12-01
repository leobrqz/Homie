// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskCancelForm } from "./TaskCancelForm";
import i18n from "../../i18n";
import ptBRTasks from "../../i18n/locales/pt-BR/tasks.json";

afterEach(cleanup);
beforeEach(async () => {
  i18n.addResourceBundle("pt-BR", "tasks", ptBRTasks, true, true);
  await i18n.changeLanguage("pt-BR");
});

function renderForm(onConfirm: (reason?: string) => void) {
  return render(
    <I18nextProvider i18n={i18n}>
      <TaskCancelForm title="Varrer a sala" busy={false} onConfirm={onConfirm} onBack={vi.fn()} />
    </I18nextProvider>,
  );
}

describe("TaskCancelForm", () => {
  it("submits with an empty optional reason", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    renderForm(onConfirm);

    const reason = screen.getByRole("textbox", { name: "Motivo do cancelamento (opcional)" });
    expect((reason as HTMLTextAreaElement).required).toBe(false);
    await user.click(screen.getByRole("button", { name: "Confirmar cancelamento" }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("preserves a supplied reason after trimming outer whitespace", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    renderForm(onConfirm);

    await user.type(screen.getByRole("textbox", { name: "Motivo do cancelamento (opcional)" }), "  Já foi resolvido  ");
    await user.click(screen.getByRole("button", { name: "Confirmar cancelamento" }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("Já foi resolvido");
  });
});
