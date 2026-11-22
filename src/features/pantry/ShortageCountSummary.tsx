interface ShortageCountSummaryProps {
  shortageCount: number;
  alertCount: number;
}

function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function ShortageCountSummary({
  shortageCount,
  alertCount,
}: ShortageCountSummaryProps) {
  return (
    <p>
      {countLabel(shortageCount, "falta aberta", "faltas abertas")} e{" "}
      {countLabel(alertCount, "alerta de saldo", "alertas de saldo")}. Sinalizações
      do mesmo item aparecem juntas.
    </p>
  );
}
