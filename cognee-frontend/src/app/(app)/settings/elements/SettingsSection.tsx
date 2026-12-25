"use client";

import { useTranslations } from "next-intl";
import type { ReactElement, ReactNode } from "react";
import { TrackPageView } from "@/modules/analytics";
import styles from "../SettingsPage.module.css";

type Section = "team" | "members" | "llm" | "mcp" | "accounts";

/** One page of the settings menu. */
export default function SettingsSection({ section, children }: { section: Section; children: ReactNode }): ReactElement {
  const t = useTranslations("settings");
  return (
    <div className={styles.page}>
      <TrackPageView page="Settings" />
      <header className={styles.header}>
        <h1>{t(`${section}.title`)}</h1>
        <p>{t(`${section}.subtitle`)}</p>
      </header>
      <div className={styles.stack}>{children}</div>
    </div>
  );
}
