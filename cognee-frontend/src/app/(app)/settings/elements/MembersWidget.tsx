"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { asMcpScope, DEFAULT_MCP_SCOPES, MCP_SCOPES, setMemberAccess, type MemberAccess } from "@/modules/permissions/teamSettings";
import { addTeamMember, getTeamMembers, removeTeamMember, type TeamMember } from "@/modules/permissions/teams";
import { ACCOUNT_KEY, useAccount } from "@/modules/accounts/useAccount";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import ModalShell from "@/ui/elements/ModalShell";
import { modalHintStyle, modalTitleStyle } from "@/ui/elements/modalStyles";
import { ghostButtonStyle, inputStyle, primaryButtonStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import HistoryCard from "./HistoryCard";
import JoinRequests from "./JoinRequests";
import ManagersOnly from "./ManagersOnly";
import TeamAgents from "./TeamAgents";
import { useMcpAccess } from "./useMcpAccess";
import { TEAMS_KEY } from "./useTeamCapabilities";

/** The people of the team and what each may do in it, and who asks to join. */
export default function MembersWidget(): ReactElement {
  const approvalRequired = useAccount().data?.approvalRequired === true;
  return (
    <ManagersOnly>
      {(teamId) => (
        <>
          <Members teamId={teamId} />
          <TeamAgents teamId={teamId} />
          {approvalRequired && <JoinRequests teamId={teamId} />}
          {approvalRequired && <HistoryCard teamId={teamId} />}
        </>
      )}
    </ManagersOnly>
  );
}

function Members({ teamId }: { teamId: string }): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  // Only the owner decides about admins, and about themselves.
  const { isOwner: iOwnIt } = useTenant();
  const queryClient = useQueryClient();
  const [newMember, setNewMember] = useState("");
  const [removing, setRemoving] = useState<TeamMember | null>(null);

  const membersKey = [...TEAMS_KEY, teamId, "members"];
  const members = useQuery({ queryKey: membersKey, queryFn: () => getTeamMembers(teamId, localInstance), retry: false });
  const { data: mcp } = useMcpAccess();
  const changeMembers = useMutation({
    mutationFn: ({ change }: { change: () => Promise<void>; done: string }) => change(),
    onSuccess: (_, { done }) => notifySuccess(t("members.updated"), done),
    onError: (error) => notifyError(t("members.notUpdated"), error, tErr),
    // The signed-in user's own MCP scope is among what can change here.
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: TEAMS_KEY }),
      queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY }),
    ]),
  });
  const busy = changeMembers.isPending;
  const teamDefault = mcp?.team
    ? t("members.mcpDefault", { level: t(`levels.${mcp.team.defaultScope}`) })
    : t("members.mcpDefaultOnly");

  function submitMember(event: FormEvent): void {
    event.preventDefault();
    const email = newMember.trim();
    if (!email) return;
    changeMembers.mutate(
      { change: () => addTeamMember(teamId, email, localInstance), done: t("members.added", { email }) },
      { onSuccess: () => setNewMember("") },
    );
  }

  function changeLimits(member: TeamMember, limits: Parameters<typeof setMemberAccess>[2]): void {
    changeMembers.mutate({
      change: () => setMemberAccess(teamId, member.id, limits, localInstance),
      done: t("members.accessChanged", { email: member.email }),
    });
  }

  return (
    <section className={styles.card}>
      {members.isError && <p className={styles.subtitle} role="alert">{t("members.failed")}</p>}
      {members.data && (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("members.person")}</th>
                <th scope="col">{t("members.access")}</th>
                <th scope="col">{t("members.mcp")}</th>
                <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {members.data.map((member) => {
                const { email } = member;
                const manages = member.access === "admin";
                const mayChange = iOwnIt || !manages;
                return (
                  <tr key={member.id}>
                    <td>
                      {email}
                      {member.isSystem && <span className={styles.subtitle}> · {t("members.system")}</span>}
                      {member.accountStatus && <span className={styles.subtitle}> · {t(`members.account.${member.accountStatus}`)}</span>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {member.isOwner ? t("owner") : mayChange ? (
                        <select aria-label={t("members.accessOf", { email })} style={selectStyle} value={member.access} disabled={busy}
                          onChange={(event) => changeLimits(member, { access: event.target.value as MemberAccess })}>
                          <option value="read">{t("levels.read")}</option>
                          <option value="write">{t("levels.write")}</option>
                          {iOwnIt && !member.isSystem && <option value="admin">{t("levels.admin")}</option>}
                        </select>
                      ) : t(`levels.${member.access}`)}
                    </td>
                    <td>
                      {mayChange ? (
                        <select aria-label={t("members.mcpOf", { email })} style={selectStyle} value={member.mcpScope ?? ""} disabled={busy}
                          onChange={(event) => changeLimits(member, { mcpScope: asMcpScope(event.target.value) })}>
                          <option value="">{teamDefault}</option>
                          {(manages ? MCP_SCOPES : DEFAULT_MCP_SCOPES).map((scope) => <option key={scope} value={scope}>{t(`levels.${scope}`)}</option>)}
                        </select>
                      ) : member.mcpScope ? t(`levels.${member.mcpScope}`) : teamDefault}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {!member.isOwner && mayChange && (
                        <button type="button" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={busy}
                          aria-label={t("members.removeMember", { email })} onClick={() => setRemoving(member)}>
                          {t("members.remove")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${styles.subtitle} ${styles.field}`}>{t("members.accessNote")}</p>
      <p className={styles.subtitle}>{t("members.adminNote")}</p>
      <p className={styles.subtitle}>{t("members.mcpNote")}</p>
      {mcp?.team?.enabled === false && <p className={styles.warning}>{t("members.mcpIsOff")}</p>}

      <div className={styles.section}>
        <h3 className={styles.label}>{t("members.add")}</h3>
        <form className="flex items-center gap-2" onSubmit={submitMember}>
          <input type="email" required aria-label={t("members.emailToAdd")} placeholder="name@example.com"
            style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newMember}
            onChange={(event) => setNewMember(event.target.value)} />
          <button type="submit" style={primaryButtonStyle} disabled={busy}>{t("members.addMember")}</button>
        </form>
      </div>

      {removing && (
        <ModalShell onClose={() => setRemoving(null)} label={t("members.removeMember", { email: removing.email })}>
          <h2 style={modalTitleStyle}>{t("members.removeQuestion", { email: removing.email })}</h2>
          <p style={modalHintStyle}>{t("members.removeNote")}</p>
          <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
            <button type="button" style={ghostButtonStyle} onClick={() => setRemoving(null)}>{t("members.cancel")}</button>
            <button type="button" style={primaryButtonStyle}
              onClick={() => {
                changeMembers.mutate({
                  change: () => removeTeamMember(teamId, removing.id, localInstance),
                  done: t("members.removed", { email: removing.email }),
                });
                setRemoving(null);
              }}>
              {t("members.removeConfirm")}
            </button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}
