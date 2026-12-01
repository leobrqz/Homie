import { useTranslation } from "react-i18next";

interface HistoryReasonProps {
  reason: string | null;
}

export function HistoryReason({ reason }: HistoryReasonProps) {
  const { t } = useTranslation("insights");
  if (!reason?.trim()) return null;

  return (
    <span className="history-reason">
      <span className="history-reason-label">{t("history.reason.label")}: </span>
      {reason}
    </span>
  );
}
