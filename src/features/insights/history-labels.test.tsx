import "../../i18n";
import i18next from "../../i18n";
import { afterEach, describe, expect, it } from "vitest";
import {
  getHistoryStatusFilterLabels,
  historyStatusLabel,
  getHistoryTypeLabels,
  localizeHistoryCsv,
} from "./history-labels";

const pt = i18next.getFixedT("pt-BR", "insights");

afterEach(async () => { await i18next.changeLanguage("pt-BR"); });

describe("history labels", () => {
  it("translates stored filter values without changing their identifiers", () => {
    expect(getHistoryStatusFilterLabels(pt).direct).toBe("Pagamento direto");
    expect(getHistoryStatusFilterLabels(pt).consume).toBe("Consumo");
    expect(getHistoryStatusFilterLabels(pt).correction_created).toBe("Correção registrada");
    expect(historyStatusLabel("movement", "consume", pt)).toBe("Consumo");
    expect(historyStatusLabel("payment", "voided", pt)).toBe("Pagamento anulado");
    expect(getHistoryTypeLabels(pt).purchase).toBe("Compra");
  });

  it("localizes CSV headers, types, and contextual statuses", () => {
    const csv = '\uFEFF"type","status",payerName,title\r\npurchase,direct,Ana,"Purchase, market"\r\n';
    expect(localizeHistoryCsv(csv, pt)).toBe(
      '\uFEFFTipo,Situação,Pagador,Registro\r\nCompra,Pagamento direto,Ana,"Purchase, market"',
    );
  });
});
