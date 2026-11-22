import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShortageCountSummary } from "./ShortageCountSummary";

describe("ShortageCountSummary", () => {
  it("uses singular for one and plural for zero or multiple counts", () => {
    expect(
      renderToStaticMarkup(
        <ShortageCountSummary shortageCount={0} alertCount={1} />,
      ),
    ).toContain(
      "0 faltas abertas e 1 alerta de saldo. Sinalizações do mesmo item aparecem juntas.",
    );

    expect(
      renderToStaticMarkup(
        <ShortageCountSummary shortageCount={1} alertCount={0} />,
      ),
    ).toContain(
      "1 falta aberta e 0 alertas de saldo. Sinalizações do mesmo item aparecem juntas.",
    );

    expect(
      renderToStaticMarkup(
        <ShortageCountSummary shortageCount={2} alertCount={3} />,
      ),
    ).toContain(
      "2 faltas abertas e 3 alertas de saldo. Sinalizações do mesmo item aparecem juntas.",
    );
  });
});
