// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FieldsSettingsPanel } from "./FieldsSettingsPanel";
import { EntityFieldsPanel } from "./EntityFieldsPanel";
import { changeAppLanguage } from "../../i18n";

afterEach(async () => {
  cleanup();
  await changeAppLanguage("pt-BR");
});

describe("FieldsSettingsPanel form buttons", () => {
  it("renders form actions as submit buttons and standalone actions as button", () => {
    const client = new QueryClient();
    client.setQueryData(["fields", "item"], [{
      id: "field-select", scope: "item", label: "Estado", kind: "select", archivedAt: null,
      options: [{ id: "option-one", label: "Ativo", archivedAt: null }],
    }]);
    render(
      <QueryClientProvider client={client}>
        <FieldsSettingsPanel />
      </QueryClientProvider>,
    );
    expect((screen.getByRole("button", { name: "Criar campo" }) as HTMLButtonElement).type).toBe("submit");
    const fieldInput = screen.getByRole("textbox", { name: "Nome de Estado" }) as HTMLInputElement;
    const optionInput = screen.getByRole("textbox", { name: "Nome da opção Ativo" }) as HTMLInputElement;
    expect(fieldInput.form).not.toBeNull();
    expect(optionInput.form).not.toBeNull();
    expect((within(fieldInput.form!).getByRole("button", { name: "Renomear" }) as HTMLButtonElement).type).toBe("submit");
    expect((within(optionInput.form!).getByRole("button", { name: "Renomear" }) as HTMLButtonElement).type).toBe("submit");
    expect((screen.getByRole("button", { name: "Adicionar opção" }) as HTMLButtonElement).type).toBe("submit");
    expect((screen.getByRole("button", { name: "Arquivar Estado" }) as HTMLButtonElement).type).toBe("button");
    expect((screen.getByRole("button", { name: "Arquivar Ativo" }) as HTMLButtonElement).type).toBe("button");
  });

  it("localizes scope, kind, field actions, and archived values in English", async () => {
    await changeAppLanguage("en");
    const client = new QueryClient();
    client.setQueryData(["fields", "item"], [{
      id: "field-select", scope: "item", label: "Status", kind: "select", archivedAt: null,
      options: [{ id: "option-one", label: "Active", archivedAt: "2026-01-01T00:00:00.000Z" }],
    }]);
    const { container } = render(
      <QueryClientProvider client={client}>
        <FieldsSettingsPanel />
      </QueryClientProvider>,
    );

    expect(container.textContent).toContain("Record type");
    expect(container.textContent).toContain("Items");
    expect(container.textContent).toContain("Field name");
    expect(container.textContent).toContain("Field type");
    expect(container.textContent).toContain("Selection");
    expect(screen.getByRole("button", { name: "Archive Status" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Rename" })).toHaveLength(2);
    expect(container.textContent).toContain("Archived");
    expect(container.textContent).not.toContain("Arquivar");
    expect(container.textContent).not.toContain("Reativar");
  });

  it("localizes entity field headings, archived hints, and save actions in English", async () => {
    await changeAppLanguage("en");
    const client = new QueryClient();
    client.setQueryData(["fields", "item"], [
      {
        id: "field-name", scope: "item", label: "Legacy note", kind: "text",
        archivedAt: "2026-01-01T00:00:00.000Z", options: [],
      },
      { id: "field-active", scope: "item", label: "Favorite", kind: "boolean", archivedAt: null, options: [] },
    ]);
    client.setQueryData(["field-values", "item", "item-1"], { "field-name": "Keep this value", "field-active": true });
    const { container } = render(
      <QueryClientProvider client={client}>
        <EntityFieldsPanel scope="item" recordId="item-1" />
      </QueryClientProvider>,
    );

    expect(container.textContent).toContain("Additional information");
    expect(container.textContent).toContain("Legacy note (archived)");
    expect(container.textContent).toContain("This value is preserved for reference.");
    expect(screen.getByRole("button", { name: "Save fields" })).toBeTruthy();
    expect(container.textContent).not.toContain("arquivado");
  });
});
