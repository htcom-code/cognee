"use client";

import { useTranslations } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import { TrackPageView } from "@/modules/analytics";
import styles from "../SettingsPage.module.css";

/** The list of teams. */
export default function SettingsSection({ children }: { children: ReactNode }): ReactElement {
  const t = useTranslations("settings.team");
  return (
    <div className={styles.page}>
      <TrackPageView page="Settings" />
      <header className={styles.header}>
        <h1>{t("title")}</h1>
        <p>{t("subtitle")}</p>
      </header>
      <div className={styles.stack}>{children}</div>
    </div>
  );
}
