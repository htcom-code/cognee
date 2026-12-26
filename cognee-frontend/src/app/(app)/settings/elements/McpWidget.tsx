"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type en from "@/i18n/messages/en.json";
import { asMcpScope, DEFAULT_MCP_SCOPES, scopeIncludes, setTeamMcp, type TeamMcp } from "@/modules/permissions/teamSettings";
import type { Team } from "@/modules/permissions/teams";
import { TEAMS_KEY } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { selectStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import McpConnect from "./McpConnect";
import { useMcpAccess } from "./useMcpAccess";
import { useWorkingTeam } from "./useWorkingTeam";

type ToolName = keyof typeof en["settings"]["mcp"]["tools"];

/** How to connect an AI tool, and what it may do for the signed-in user in a team, or with null in their own space. */
export default function McpWidget({ team }: { team: Team | null }): ReactElement | null {
  const t = useTranslations("settings");
  const workingTeam = useWorkingTeam();
  const { data: mcp, isError } = useMcpAccess(team?.id ?? null);

  if (isError) return <section className={styles.card}><p className={styles.subtitle} role="alert">{t("mcp.failed")}</p></section>;
  if (!mcp) return null;

  return (
    <>
      <McpConnect mcp={mcp} />
      {team?.access === "admin" && mcp.team && <TeamSettings teamId={team.id} team={mcp.team} />}
      <section className={styles.card}>
        <h2>{t("mcp.toolsTitle")}</h2>
        <p className={styles.subtitle}>
          {mcp.team && !mcp.team.enabled ? t("mcp.isOff") : t(`mcp.yourScope.${mcp.scope}`)}
        </p>
        {team && team.id !== workingTeam?.tenant_id && <p className={styles.subtitle}>{t("mcp.otherTeam")}</p>}
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("mcp.tool")}</th>
                <th scope="col">{t("mcp.does")}</th>
                <th scope="col">{t("mcp.needs")}</th>
                <th scope="col">{t("mcp.forYou")}</th>
              </tr>
            </thead>
            <tbody>
              {mcp.tools.map(({ name, access }) => (
                <tr key={name}>
                  <td><code>{name}</code></td>
                  <td>{t(`mcp.tools.${name as ToolName}`)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{t(`mcp.need.${access}`)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {t(scopeIncludes(mcp.scope, access) || ALWAYS_ALLOWED.has(name) ? "mcp.allowed" : "mcp.refused")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

// They work at any scope: without them nobody could leave a team that switched MCP off.
const ALWAYS_ALLOWED = new Set(["list_teams", "select_team"]);

function TeamSettings({ teamId, team }: { teamId: string; team: TeamMcp }): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (settings: TeamMcp) => setTeamMcp(teamId, settings, localInstance),
    onSuccess: () => notifySuccess(t("mcp.changed"), t("mcp.changedNote")),
    onError: (error) => notifyError(t("mcp.notChanged"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey: TEAMS_KEY }),
  });
  return (
    <section className={styles.card}>
      <h2>{t("mcp.teamTitle")}</h2>
      <p className={styles.subtitle}>{t("mcp.teamNote")}</p>
      <div className={styles.section}>
        <label className="flex items-center gap-2" style={{ fontSize: 14 }}>
          <input type="checkbox" checked={team.enabled} disabled={change.isPending}
            onChange={(event) => change.mutate({ ...team, enabled: event.target.checked })} />
          {t("mcp.enabled")}
        </label>
        <p className={styles.subtitle}>{t("mcp.enabledNote")}</p>
      </div>
      <div className={styles.section}>
        <h3 className={styles.label}>{t("mcp.defaultScope")}</h3>
        <p className={styles.subtitle}>{t("mcp.defaultScopeNote")}</p>
        <div className={styles.field}>
          <select aria-label={t("mcp.defaultScope")} style={selectStyle} value={team.defaultScope} disabled={change.isPending}
            onChange={(event) => change.mutate({ ...team, defaultScope: asMcpScope(event.target.value) ?? team.defaultScope })}>
            {DEFAULT_MCP_SCOPES.map((scope) => <option key={scope} value={scope}>{t(`levels.${scope}`)}</option>)}
          </select>
        </div>
      </div>
    </section>
  );
}
