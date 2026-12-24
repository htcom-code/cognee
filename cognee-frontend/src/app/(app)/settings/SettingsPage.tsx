"use client";

import { useTranslations } from "next-intl";
import AccountWidget from "./elements/AccountWidget";
import LanguageWidget from "./elements/LanguageWidget";
import ProfileWidget from "./elements/ProfileWidget";
import SecurityWidget from "./elements/SecurityWidget";
import TeamWidget from "./elements/TeamWidget";
import { TrackPageView } from "@/modules/analytics";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import styles from "./SettingsPage.module.css";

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
        {isCloudEnvironment() ? <ProfileWidget /> : <AccountWidget />}
        <SecurityWidget />
        <LanguageWidget />
        {!isCloudEnvironment() && <TeamWidget />}
      </div>
    </div>
  );
}
