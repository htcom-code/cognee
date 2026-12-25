"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount } from "@/modules/accounts/useAccount";
import { TEAMS_KEY, useMyTeams } from "@/modules/permissions/useMyTeams";
import styles from "../SettingsPage.module.css";
import CreateTeam from "./CreateTeam";
import McpWidget from "./McpWidget";
import MyTeamRequests from "./MyTeamRequests";
import { teamPath } from "./teamTabs";
import { useWorkingTeam } from "./useWorkingTeam";

/** The signed-in user's teams, each with a page of its own, and the ways into another one. */
export default function TeamsWidget(): ReactElement {
  const t = useTranslations("settings");
  const router = useRouter();
  const queryClient = useQueryClient();
  const workingTeam = useWorkingTeam();
  const { data: account } = useAccount();
  const { data: teams, isError } = useMyTeams();
  const manages = teams?.some(({ access }) => access === "admin") === true;

  return (
    <>
      <section className={styles.card}>
        <h2>{t("team.mine")}</h2>
        <p className={styles.subtitle}>{t("team.mineNote")}</p>
        {isError && <p className={styles.subtitle} role="alert">{t("team.teamsFailed")}</p>}
        {teams?.length === 0 && <p className={`${styles.subtitle} ${styles.field}`}>{t("team.none")}</p>}
        {teams && teams.length > 0 && (
          <div className={`${styles.scroll} ${styles.field}`}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t("account.team")}</th>
                  <th scope="col">{t("team.yourLevel")}</th>
                  {manages && <th scope="col">{t("teamPage.tabs.members")}</th>}
                  {manages && account?.approvalRequired && <th scope="col">{t("teamPage.tabs.requests")}</th>}
                </tr>
              </thead>
              <tbody>
                {teams.map((team) => (
                  <tr key={team.id}>
                    <td>
                      <Link href={teamPath(team.id)} className={styles.link}>{team.name}</Link>
                      {team.id === workingTeam?.tenant_id && <span className={styles.subtitle}> · {t("team.workingIn")}</span>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{team.isOwner ? t("owner") : t(`levels.${team.access}`)}</td>
                    {manages && <td>{team.memberCount}</td>}
                    {manages && account?.approvalRequired && (
                      <td>
                        {team.waitingRequests ? <Link href={teamPath(team.id, "requests")} className={styles.link}>{t("team.waiting", { count: team.waitingRequests })}</Link> : team.waitingRequests}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <CreateTeam select={false} onCreated={(teamId) => {
          void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
          router.push(teamPath(teamId));
        }} />
      </section>
      {account?.approvalRequired && <MyTeamRequests />}
      {/* In a team, how to connect is on its page. */}
      {account && !workingTeam && <McpWidget team={null} />}
    </>
  );
}
