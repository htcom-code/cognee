"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import styles from "../SettingsPage.module.css";
import { useTeam } from "./useTeam";

/**
 * Shows a part of the settings to the owner and admins of the team, and says so to everybody else.
 * The server refuses them all the same.
 */
export default function ManagersOnly({ children }: { children: (teamId: string) => ReactElement }): ReactElement | null {
  const t = useTranslations("settings");
  const { teamId, can, isLoading } = useTeam();
  if (isLoading) return null;
  if (teamId === null || !can.canManageUsers) {
    return <section className={styles.card}><p className={styles.subtitle}>{t("managersOnly")}</p></section>;
  }
  return children(teamId);
}
