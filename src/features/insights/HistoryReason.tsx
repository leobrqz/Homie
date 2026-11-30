interface HistoryReasonProps {
  reason: string | null;
}

export function HistoryReason({ reason }: HistoryReasonProps) {
  if (!reason?.trim()) return null;

  return (
    <span className="history-reason">
      <span className="history-reason-label">Motivo: </span>
      {reason}
    </span>
  );
}
