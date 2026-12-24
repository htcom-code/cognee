"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import type { WorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useLocalUser } from "@/modules/users/useLocalUser";
import styles from "../SettingsPage.module.css";
import type { TeamRole } from "./teamRole";
import { useTeamCapabilities } from "./useTeamCapabilities";

function roleWith(can: WorkspaceCapabilities): TeamRole {
  if (can.canManageAdmins) return "owner";
  return can.canManageUsers ? "admin" : "member";
}

/** Who is signed in to a self-hosted server, and as what. */
export default function AccountWidget(): ReactElement {
  const t = useTranslations("settings");
  const { data: user } = useLocalUser();
  const { tenant } = useTenant();
  const team = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant : null;
  const { data: can } = useTeamCapabilities(team?.tenant_id ?? null);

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
          {team && can && ` · ${t(`roles.${roleWith(can)}`)}`}
        </p>
      </div>
    </section>
  );
}
