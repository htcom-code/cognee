"use client";

import type { ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isLocale, LOCALE_NAMES, localeCookie } from "@/i18n/locale";
import { selectStyle } from "@/ui/elements/panelTokens";
import reloadPage from "@/utils/reloadPage";
import styles from "../SettingsPage.module.css";

/** The language of the UI, kept in a cookie of this browser. */
export default function LanguageWidget(): ReactElement {
  const t = useTranslations("settings.language");
  const locale = useLocale();

  function changeLanguage(next: string): void {
    if (!isLocale(next)) return;
    document.cookie = localeCookie(next);
    reloadPage();
  }

  return (
    <section className={styles.card} aria-labelledby="language-heading">
      <h2 id="language-heading">{t("title")}</h2>
      <p className={styles.subtitle}>{t("subtitle")}</p>
      <div className={styles.section}>
        <select aria-labelledby="language-heading" style={selectStyle} value={locale}
          onChange={(event) => changeLanguage(event.target.value)}>
          {Object.entries(LOCALE_NAMES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>
    </section>
  );
}
