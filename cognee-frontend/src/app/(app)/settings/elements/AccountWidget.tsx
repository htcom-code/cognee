"use client";

import type { ReactElement } from "react";
import type { WorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useLocalUser } from "@/modules/users/useLocalUser";
import styles from "../SettingsPage.module.css";
import { useTeamCapabilities } from "./useTeamCapabilities";

function roleWith(can: WorkspaceCapabilities): string {
  if (can.canManageAdmins) return "Owner";
  return can.canManageUsers ? "Admin" : "Member";
}

/** Who is signed in to a self-hosted server, and as what. */
export default function AccountWidget(): ReactElement {
  const { data: user } = useLocalUser();
  const { tenant } = useTenant();
  const team = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant : null;
  const { data: can } = useTeamCapabilities(team?.tenant_id ?? null);

  return (
    <section className={styles.card} aria-labelledby="account-heading">
      <h2 id="account-heading">Account</h2>
      <p className={styles.subtitle}>The account you are signed in with</p>
      <div className={styles.section}>
        <h3 className={styles.label}>Email</h3>
        <p className={styles.subtitle}>{user?.email}</p>
      </div>
      <div className={styles.section}>
        <h3 className={styles.label}>Team</h3>
        <p className={styles.subtitle}>
          {team ? team.tenant_name : "Personal (no team)"}
          {team && can && ` · ${roleWith(can)}`}
        </p>
      </div>
    </section>
  );
}
