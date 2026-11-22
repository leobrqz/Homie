import { describe, expect, it } from "vitest";
import {
  historyStatusFilterLabels,
  historyStatusLabel,
  historyTypeLabels,
  localizeHistoryCsv,
} from "./history-labels";

describe("history labels", () => {
  it("keeps stored filter values while providing Portuguese options", () => {
    expect(historyStatusFilterLabels.direct).toBe("Pagamento direto");
    expect(historyStatusFilterLabels.consume).toBe("Consumo");
    expect(historyStatusFilterLabels.correction_created).toBe(
      "Correção registrada",
    );
    expect(historyStatusLabel("movement", "consume")).toBe("Consumo");
    expect(historyStatusLabel("payment", "voided")).toBe("Pagamento anulado");
    expect(historyTypeLabels.purchase).toBe("Compra");
  });

  it("localizes type and contextual status in CSV, including Pagador", () => {
    const csv =
      '\uFEFF"Tipo","Situação",payerName,title\r\npurchase,direct,Ana,"Compra, mercado"\r\n';

    expect(localizeHistoryCsv(csv)).toBe(
      '\uFEFFTipo,Situação,Pagador,title\r\nCompra,Pagamento direto,Ana,"Compra, mercado"',
    );
  });
});
