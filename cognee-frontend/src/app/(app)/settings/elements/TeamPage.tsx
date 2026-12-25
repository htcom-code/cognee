"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactElement } from "react";
import { useAccount } from "@/modules/accounts/useAccount";
import { TrackPageView } from "@/modules/analytics";
import type { Team } from "@/modules/permissions/teams";
import { useMyTeams } from "@/modules/permissions/useMyTeams";
import styles from "../SettingsPage.module.css";
import HistoryCard from "./HistoryCard";
import JoinRequests from "./JoinRequests";
import LlmWidget from "./LlmWidget";
import McpWidget from "./McpWidget";
import MembersWidget from "./MembersWidget";
import TeamShares from "./TeamShares";
import { teamPath, visibleTabs, type TeamTab } from "./teamTabs";
import { useWorkingTeam } from "./useWorkingTeam";

/** One team, whichever the user works in. Without a tab it opens the first one they may see. */
export default function TeamPage({ teamId, tab }: { teamId: string; tab?: TeamTab }): ReactElement | null {
  const t = useTranslations("settings");
  const router = useRouter();
  const workingTeam = useWorkingTeam();
  const account = useAccount();
  const teams = useMyTeams();
  const team = teams.data?.find(({ id }) => id === teamId);
  const tabs = team && !account.isPending ? visibleTabs(team, account.data?.approvalRequired === true) : [];
  // A manager's tab is only missing on a server that does not have it.
  const opensFirst = tabs.length > 0 && (tab === undefined || (team?.access === "admin" && !tabs.includes(tab)));
  const first = opensFirst ? teamPath(teamId, tabs[0]) : null;
  useEffect(() => {
    if (first) router.replace(first);
  }, [first, router]);

  if (teams.isPending || account.isPending || first) return null;

  return (
    <div className={styles.page}>
      <TrackPageView page="Settings" />
      <header className={styles.header}>
        <Link href="/settings/teams" className={styles.back}>← {t("team.mine")}</Link>
        {team && (
          <>
            <h1>{team.name}</h1>
            <p>{t("teamPage.yourLevel", { level: team.isOwner ? t("owner") : t(`levels.${team.access}`) })}</p>
            <p>
              {workingTeam?.tenant_id === teamId ? t("teamPage.isWorkingTeam")
                : t("teamPage.isOtherTeam", { team: workingTeam?.tenant_name ?? t("noTeam") })}
            </p>
          </>
        )}
      </header>
      {team && (
        <nav className={styles.tabs} aria-label={team.name}>
          {tabs.map((name) => (
            <Link key={name} href={teamPath(teamId, name)} className={styles.tab} aria-current={name === tab ? "page" : undefined}>
              {t(`teamPage.tabs.${name}`)}{name === "requests" && team.waitingRequests ? ` (${team.waitingRequests})` : ""}
            </Link>
          ))}
        </nav>
      )}
      <div className={styles.stack}>
        {teams.isError ? <Note alert text={t("team.teamsFailed")} />
          : !team ? <Note text={t("teamPage.notYours")} />
          : tab && tabs.includes(tab) ? <TabContent team={team} tab={tab} />
          : <Note text={t("managersOnly")} />}
      </div>
    </div>
  );
}

function Note({ text, alert }: { text: string; alert?: boolean }): ReactElement {
  return <section className={styles.card}><p className={styles.subtitle} role={alert ? "alert" : undefined}>{text}</p></section>;
}

function TabContent({ team, tab }: { team: Team; tab: TeamTab }): ReactElement {
  switch (tab) {
    case "members": return <MembersWidget team={team} />;
    case "requests": return <JoinRequests teamId={team.id} />;
    case "shares": return <TeamShares teamId={team.id} />;
    case "llm": return <LlmWidget teamId={team.id} />;
    case "mcp": return <McpWidget team={team} />;
    case "history": return <HistoryCard teamId={team.id} />;
  }
}
