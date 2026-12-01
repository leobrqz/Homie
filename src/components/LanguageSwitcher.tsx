import { useTranslation } from "react-i18next";
import {
  changeAppLanguage,
  getAppLanguage,
  type AppLanguage,
} from "../i18n";

export function LanguageSwitcher() {
  const { t } = useTranslation("common");
  const language = getAppLanguage();
  return (
    <label className="language-switcher">
      <span className="sr-only">{t("language")}</span>
      <select
        aria-label={t("language")}
        value={language}
        onChange={(event) => void changeAppLanguage(event.target.value as AppLanguage)}
      >
        <option value="pt-BR">{t("language.portuguese")}</option>
        <option value="en">{t("language.english")}</option>
      </select>
    </label>
  );
}
