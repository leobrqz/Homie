import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FieldsSettingsPanel } from "./FieldsSettingsPanel";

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
});
