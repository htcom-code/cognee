"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTeamAgents } from "@/modules/permissions/teams";
import { TEAMS_KEY } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import styles from "../SettingsPage.module.css";

/** The agent accounts that work in the team, each with the person it acts for. */
export default function TeamAgents({ teamId }: { teamId: string }): ReactElement | null {
  const t = useTranslations("settings");
  const { localInstance } = useCogniInstance();
  const { data: agents } = useQuery({ queryKey: [...TEAMS_KEY, teamId, "agents"], queryFn: () => getTeamAgents(teamId, localInstance), retry: false });
  if (!agents || agents.length === 0) return null;
  return (
    <section className={styles.card}>
      <h2>{t("teamAgents.title")}</h2>
      <p className={styles.subtitle}>{t("teamAgents.note")}</p>
      <div className={`${styles.scroll} ${styles.field}`}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t("teamAgents.agent")}</th>
              <th scope="col">{t("teamAgents.createdBy")}</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((agent) => <tr key={agent.id}><td>{agent.name}</td><td>{agent.createdBy}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}
