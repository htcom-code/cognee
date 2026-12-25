"use client";

import { useTranslations } from "next-intl";
import LanguageWidget from "./elements/LanguageWidget";
import ProfileWidget from "./elements/ProfileWidget";
import SecurityWidget from "./elements/SecurityWidget";
import { TrackPageView } from "@/modules/analytics";
import styles from "./SettingsPage.module.css";

/** The settings of Cognee Cloud. A self-hosted server has SettingsSection and ProfileDialog. */
export default function SettingsPage() {
  const t = useTranslations("settings");
  return (
    <div className={styles.page}>
      <TrackPageView page="Settings" />
      <header className={styles.header}>
        <h1>{t("title")}</h1>
        <p>{t("subtitle")}</p>
      </header>
      <div className={styles.grid}>
        <ProfileWidget />
        <SecurityWidget />
        <LanguageWidget />
      </div>
    </div>
  );
}
