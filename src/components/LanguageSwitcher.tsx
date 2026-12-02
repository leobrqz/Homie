import { useId, useState } from "react";
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  changeAppLanguage,
  getAppLanguage,
  type AppLanguage,
} from "../i18n";

function Flag({ language }: { language: AppLanguage }) {
  if (language === "pt-BR") {
    return (
      <svg aria-hidden="true" className="language-flag" viewBox="0 0 24 16">
        <rect width="24" height="16" rx="2" fill="#16834b" />
        <path d="M12 2.2 21 8l-9 5.8L3 8z" fill="#f7d447" />
        <circle cx="12" cy="8" r="3.35" fill="#2462a5" />
        <path d="M9.1 7.35c1.85-.55 3.85-.27 5.55.72" fill="none" stroke="#fff" strokeWidth=".55" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" className="language-flag" viewBox="0 0 24 16">
      <rect width="24" height="16" rx="2" fill="#234477" />
      <path d="M0 0 24 16M24 0 0 16" stroke="#fff" strokeWidth="4" />
      <path d="M0 0 24 16M24 0 0 16" stroke="#c73a48" strokeWidth="1.5" />
      <path d="M12 0v16M0 8h24" stroke="#fff" strokeWidth="5" />
      <path d="M12 0v16M0 8h24" stroke="#c73a48" strokeWidth="2.5" />
    </svg>
  );
}

export function LanguageSwitcher({
  expanded: controlledExpanded,
  onExpandedChange,
}: {
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const { t } = useTranslation("common");
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  const panelId = useId();
  const language = getAppLanguage();

  const toggle = () => {
    const next = !expanded;
    if (onExpandedChange) onExpandedChange(next);
    else setLocalExpanded(next);
  };

  return (
    <section className="language-panel">
      <button
        type="button"
        className="language-panel__trigger"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={toggle}
      >
        <Languages size={17} aria-hidden="true" />
        <span>{t("language")}</span>
      </button>
      <div
        id={panelId}
        className="language-panel__options"
        role="group"
        aria-label={t("language")}
        hidden={!expanded}
      >
        {(["pt-BR", "en"] as const).map((option) => (
          <button
            key={option}
            type="button"
            className="language-panel__option"
            aria-pressed={language === option}
            onClick={() => void changeAppLanguage(option)}
          >
            <Flag language={option} />
            <span>{t(option === "pt-BR" ? "language.portuguese" : "language.english")}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
