import type { HistoryType } from "../../../shared/insights";

export const historyTypeLabels: Record<HistoryType, string> = {
  purchase: "Compra",
  shortage: "Falta",
  movement: "Movimento de estoque",
  activity: "Atividade",
  payment: "Pagamento",
  charge: "Conta",
  audit: "Correção",
};

export const historyStatusFilterLabels: Record<string, string> = {
  open: "Em aberto",
  resolved: "Resolvida",
  in: "Entrada",
  consume: "Consumo",
  loss: "Perda",
  adjustment: "Ajuste",
  valid: "Registrada",
  invalidated: "Invalidada",
  direct: "Pagamento direto",
  invoice: "Fatura de cartão",
  partial: "Parcialmente paga",
  paid: "Quitada",
  waived: "Dispensada",
  cancelled: "Cancelado",
  voided: "Anulado",
  charge: "Encargo",
  external: "Gasto externo",
  created: "Criado",
  updated: "Atualizado",
  replaced: "Substituído",
  correction_created: "Correção registrada",
  purchase_linked: "Compra conciliada",
  uploaded: "Comprovante anexado",
  removed: "Comprovante removido",
  completed: "Concluído",
  reopened: "Reaberto",
  archived: "Arquivado",
  renamed: "Renomeado",
  restored: "Restaurado",
  resolution_reverted: "Resolução revertida",
  values_updated: "Campos atualizados",
};

const contextualStatusLabels: Partial<
  Record<HistoryType, Record<string, string>>
> = {
  purchase: {
    cancelled: "Compra cancelada",
    direct: "Pagamento direto",
    invoice: "Fatura de cartão",
  },
  shortage: { open: "Em aberto", resolved: "Resolvida" },
  movement: {
    cancelled: "Movimento cancelado",
    in: "Entrada",
    consume: "Consumo",
    loss: "Perda",
    adjustment: "Ajuste",
  },
  activity: { valid: "Registrada", invalidated: "Invalidada" },
  payment: {
    voided: "Pagamento anulado",
    direct: "Pagamento direto",
    invoice: "Pagamento por fatura",
  },
  charge: {
    waived: "Dispensada",
    open: "Em aberto",
    partial: "Parcialmente paga",
    paid: "Quitada",
    voided: "Linha cancelada",
    charge: "Encargo",
    external: "Gasto externo",
  },
  audit: {
    created: "Criado",
    updated: "Atualizado",
    waived: "Dispensado",
    voided: "Anulado",
    replaced: "Substituído",
    correction_created: "Correção registrada",
    purchase_linked: "Compra conciliada",
    uploaded: "Comprovante anexado",
    removed: "Comprovante removido",
    completed: "Concluído",
    reopened: "Reaberto",
    cancelled: "Cancelado",
    archived: "Arquivado",
    renamed: "Renomeado",
    restored: "Restaurado",
    resolution_reverted: "Resolução revertida",
    values_updated: "Campos atualizados",
  },
};

export function historyStatusLabel(type: string | null, status: string | null) {
  if (!status) return "—";
  const byType = contextualStatusLabels[type as HistoryType]?.[status];
  return byType ?? historyStatusFilterLabels[status] ?? status;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === '"' && value.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(value);
      value = "";
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function localizeHistoryCsv(text: string) {
  const rows = parseCsv(text);
  const headers = rows[0];
  if (!headers) return text;
  const headerLabels: Record<string, string> = {
    payerName: "Pagador",
    type: "Tipo",
    status: "Situação",
  };
  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index];
    if (header) headers[index] = headerLabels[header] ?? header;
  }
  const typeColumn = headers.indexOf("Tipo");
  const statusColumn = headers.indexOf("Situação");
  if (typeColumn < 0 && statusColumn < 0) return text;
  for (const row of rows.slice(1)) {
    const type = typeColumn < 0 ? null : row[typeColumn];
    if (typeColumn >= 0 && type) {
      row[typeColumn] = historyTypeLabels[type as HistoryType] ?? type;
    }
    if (statusColumn >= 0 && row[statusColumn]) {
      row[statusColumn] = historyStatusLabel(type, row[statusColumn] ?? null);
    }
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}
