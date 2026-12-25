"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useLocalUser } from "@/modules/users/useLocalUser";
import styles from "../SettingsPage.module.css";
import { useMyTeams } from "./useMyTeams";

/** Who is signed in to a self-hosted server, and what they may do in the team they work in. */
export default function AccountWidget(): ReactElement {
  const t = useTranslations("settings");
  const { data: user } = useLocalUser();
  const { tenant } = useTenant();
  const team = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant : null;
  const { data: teams } = useMyTeams();
  const mine = teams?.find(({ id }) => id === team?.tenant_id);

  return (
    <section className={styles.card} aria-labelledby="account-heading">
      <h2 id="account-heading">{t("account.title")}</h2>
      <p className={styles.subtitle}>{t("account.subtitle")}</p>
      <div className={styles.section}>
        <h3 className={styles.label}>{t("account.email")}</h3>
        <p className={styles.subtitle}>{user?.email}</p>
      </div>
      <div className={styles.section}>
        <h3 className={styles.label}>{t("account.team")}</h3>
        <p className={styles.subtitle}>
          {team ? team.tenant_name : t("noTeam")}
          {mine && ` · ${mine.isOwner ? t("owner") : t(`levels.${mine.access}`)}`}
        </p>
      </div>
    </section>
  );
}
