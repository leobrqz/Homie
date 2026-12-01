import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { FieldsSettingsPanel } from "./FieldsSettingsPanel";
import { EntityFieldsPanel } from "./EntityFieldsPanel";
import { changeAppLanguage } from "../../i18n";

afterEach(async () => {
  await changeAppLanguage("pt-BR");
});

describe("FieldsSettingsPanel form buttons", () => {
  it("renders form actions as submit buttons and standalone actions as button", () => {
    const client = new QueryClient();
    client.setQueryData(["fields", "item"], [{
      id: "field-select", scope: "item", label: "Estado", kind: "select", archivedAt: null,
      options: [{ id: "option-one", label: "Ativo", archivedAt: null }],
    }]);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <FieldsSettingsPanel />
      </QueryClientProvider>,
    );
    expect(html).toMatch(/<form class="field-create-row">[\s\S]*?<button[^>]*type="submit"[^>]*>[\s\S]*?Criar campo/);
    expect(html.match(/<button[^>]*type="submit"/g)).toHaveLength(4);
    expect(html.match(/<button[^>]*type="button"/g)).toHaveLength(2);
  });

  it("localizes scope, kind, field actions, and archived values in English", async () => {
    await changeAppLanguage("en");
    const client = new QueryClient();
    client.setQueryData(["fields", "item"], [{
      id: "field-select", scope: "item", label: "Status", kind: "select", archivedAt: null,
      options: [{ id: "option-one", label: "Active", archivedAt: "2026-01-01T00:00:00.000Z" }],
    }]);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <FieldsSettingsPanel />
      </QueryClientProvider>,
    );

    expect(html).toContain("Record type");
    expect(html).toContain("Items");
    expect(html).toContain("Field name");
    expect(html).toContain("Field type");
    expect(html).toContain("Selection");
    expect(html).toContain("Archive Status");
    expect(html).toContain("Rename");
    expect(html).toContain("Archived");
    expect(html).not.toContain("Arquivar");
    expect(html).not.toContain("Reativar");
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
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <EntityFieldsPanel scope="item" recordId="item-1" />
      </QueryClientProvider>,
    );

    expect(html).toContain("Additional information");
    expect(html).toContain("Legacy note (archived)");
    expect(html).toContain("This value is preserved for reference.");
    expect(html).toContain("Save fields");
    expect(html).not.toContain("arquivado");
  });
});
