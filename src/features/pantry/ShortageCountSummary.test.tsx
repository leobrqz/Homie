import "../../i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShortageCountSummary } from "./ShortageCountSummary";

describe("ShortageCountSummary", () => {
  it("formats singular and plural shortage and alert counts", () => {
    expect(renderToStaticMarkup(<ShortageCountSummary shortageCount={0} alertCount={1} />)).toContain("0 faltas em aberto \u00b7 1 alerta de estoque");
    expect(renderToStaticMarkup(<ShortageCountSummary shortageCount={1} alertCount={0} />)).toContain("1 falta em aberto \u00b7 0 alertas de estoque");
    expect(renderToStaticMarkup(<ShortageCountSummary shortageCount={2} alertCount={3} />)).toContain("2 faltas em aberto \u00b7 3 alertas de estoque");
  });
});
