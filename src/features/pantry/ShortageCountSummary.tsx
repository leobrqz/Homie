import { useTranslation } from "react-i18next";

interface ShortageCountSummaryProps {
  shortageCount: number;
  alertCount: number;
}

export function ShortageCountSummary({
  shortageCount,
  alertCount,
}: ShortageCountSummaryProps) {
  const { t } = useTranslation("pantry");
  const shortages = t("summary.shortageCount", { count: shortageCount });
  const alerts = t("summary.alertCount", { count: alertCount });
  return <p>{t("summary.counts", { shortages, alerts })}</p>;
}
