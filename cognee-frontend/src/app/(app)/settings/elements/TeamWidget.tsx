"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { setWorkspaceAdmin } from "@/modules/permissions/workspaceAdmins";
import { NO_CAPABILITIES } from "@/modules/permissions/workspaceCapabilities";
import {
  addTeamMember, createTeam, getMyTeams, getTeamMembers, removeTeamMember, selectTeam, type TeamMember,
} from "@/modules/permissions/teams";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { BORDER_SOFT, TEXT, TEXT_FAINT, ghostButtonStyle, inputStyle, primaryButtonStyle, selectStyle } from "@/ui/elements/panelTokens";
import ModalShell from "@/ui/elements/ModalShell";
import { modalHintStyle, modalTitleStyle } from "@/ui/elements/modalStyles";
import { notifyFailure, notifySuccess } from "@/utils/memberNotifications";
import reloadPage from "@/utils/reloadPage";
import styles from "../SettingsPage.module.css";
import type { TeamRole } from "./teamRole";
import { TEAMS_KEY, useTeamCapabilities } from "./useTeamCapabilities";

function roleOf(member: TeamMember): TeamRole {
  if (member.isOwner) return "owner";
  return member.isAdmin ? "admin" : "member";
}

/** The team the user works in: choose or create one and, for who may, manage its people. */
export default function TeamWidget(): ReactElement {
  const t = useTranslations("settings");
  const { localInstance } = useCogniInstance();
  const { tenant } = useTenant();
  const queryClient = useQueryClient();
  const teamId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;
  const [newTeam, setNewTeam] = useState("");
  const [newMember, setNewMember] = useState("");
  const [removing, setRemoving] = useState<TeamMember | null>(null);

  const teams = useQuery({ queryKey: TEAMS_KEY, queryFn: () => getMyTeams(localInstance), retry: false });
  const { data: can = NO_CAPABILITIES } = useTeamCapabilities(teamId);
  const members = useQuery({
    queryKey: [...TEAMS_KEY, teamId, "members"],
    queryFn: () => getTeamMembers(teamId ?? "", localInstance),
    enabled: teamId !== null && can.canManageUsers,
    retry: false,
  });

  // Everything on screen belongs to the team being worked in, so a change of team starts over.
  const changeTeam = useMutation({
    mutationFn: (change: () => Promise<void>) => change(),
    onSuccess: reloadPage,
    onError: (error) => notifyFailure(t("team.teamUnchanged"), error),
  });
  const changeMembers = useMutation({
    mutationFn: ({ change }: { change: () => Promise<void>; done: string }) => change(),
    onSuccess: (_, { done }) => notifySuccess(t("team.updated"), done),
    onError: (error) => notifyFailure(t("team.notUpdated"), error),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...TEAMS_KEY, teamId, "members"] }),
  });
  const busy = changeTeam.isPending || changeMembers.isPending;

  function submitTeam(event: FormEvent): void {
    event.preventDefault();
    const name = newTeam.trim();
    if (name) changeTeam.mutate(() => createTeam(name, localInstance));
  }

  function submitMember(event: FormEvent): void {
    event.preventDefault();
    const email = newMember.trim();
    if (!teamId || !email) return;
    changeMembers.mutate(
      { change: () => addTeamMember(teamId, email, localInstance), done: t("team.added", { email }) },
      { onSuccess: () => setNewMember("") },
    );
  }

  return (
    <section className={`${styles.card} ${styles.wide}`} aria-labelledby="team-heading">
      <h2 id="team-heading">{t("team.title")}</h2>
      <p className={styles.subtitle}>
        {t("team.subtitle")}
      </p>

      <div className={styles.section}>
        <h3 className={styles.label}>{t("team.workingIn")}</h3>
        {teams.isError ? (
          <p className={styles.subtitle} role="alert">{t("team.teamsFailed")}</p>
        ) : (
          <select aria-label={t("team.workingIn")} style={selectStyle} value={teamId ?? ""} disabled={busy || !teams.data}
            onChange={(event) => {
              const next = event.target.value || null;
              changeTeam.mutate(() => selectTeam(next, localInstance));
            }}>
            <option value="">{t("noTeam")}</option>
            {(teams.data ?? []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        )}
      </div>

      {teamId !== null && (
        <div className={styles.section}>
          <h3 className={styles.label}>{t("team.members")}</h3>
          {!can.canManageUsers && <p className={styles.subtitle}>{t("team.membersManaged")}</p>}
          {members.isError && <p className={styles.subtitle} role="alert">{t("team.membersFailed")}</p>}
          {members.data && (
            <ul style={{ listStyle: "none", margin: "0 0 12px", padding: 0, border: `1px solid ${BORDER_SOFT}`, borderRadius: 10 }}>
              {members.data.map((member, index) => (
                <li key={member.id} className="flex items-center gap-3"
                  style={{ padding: "10px 14px", borderTop: index === 0 ? "none" : `1px solid ${BORDER_SOFT}` }}>
                  <span className="flex-1 min-w-0 truncate" style={{ fontSize: 14, color: TEXT }}>{member.email}</span>
                  <span style={{ fontSize: 12, color: TEXT_FAINT }}>{t(`roles.${roleOf(member)}`)}</span>
                  {!member.isOwner && can.canManageAdmins && (
                    <button type="button" style={ghostButtonStyle} disabled={busy}
                      aria-label={t(member.isAdmin ? "team.removeAdminFrom" : "team.makeAdminOf", { email: member.email })}
                      onClick={() => changeMembers.mutate({
                        change: () => setWorkspaceAdmin(member.id, teamId, !member.isAdmin, localInstance),
                        done: t(member.isAdmin ? "team.nowMember" : "team.nowAdmin", { email: member.email }),
                      })}>
                      {t(member.isAdmin ? "team.removeAdmin" : "team.makeAdmin")}
                    </button>
                  )}
                  {!member.isOwner && (
                    <button type="button" style={ghostButtonStyle} disabled={busy}
                      aria-label={t("team.removeMember", { email: member.email })} onClick={() => setRemoving(member)}>
                      {t("team.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {can.canManageUsers && (
            <form className="flex items-center gap-2" onSubmit={submitMember}>
              <input type="email" required aria-label={t("team.emailToAdd")} placeholder="name@example.com"
                style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newMember}
                onChange={(event) => setNewMember(event.target.value)} />
              <button type="submit" style={primaryButtonStyle} disabled={busy}>{t("team.addMember")}</button>
            </form>
          )}
        </div>
      )}

      <div className={styles.section}>
        <h3 className={styles.label}>{t("team.newTeam")}</h3>
        <form className="flex items-center gap-2" onSubmit={submitTeam}>
          <input required aria-label={t("team.newTeamName")} placeholder={t("team.teamName")}
            style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newTeam}
            onChange={(event) => setNewTeam(event.target.value)} />
          <button type="submit" style={ghostButtonStyle} disabled={busy}>{t("team.createTeam")}</button>
        </form>
      </div>

      {removing && teamId !== null && (
        <ModalShell onClose={() => setRemoving(null)} label={t("team.removeMember", { email: removing.email })}>
          <h2 style={modalTitleStyle}>{t("team.removeQuestion", { email: removing.email })}</h2>
          <p style={modalHintStyle}>
            {t("team.removeNote")}
          </p>
          <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
            <button type="button" style={ghostButtonStyle} onClick={() => setRemoving(null)}>{t("team.cancel")}</button>
            <button type="button" style={primaryButtonStyle}
              onClick={() => {
                changeMembers.mutate({
                  change: () => removeTeamMember(teamId, removing.id, localInstance),
                  done: t("team.removed", { email: removing.email }),
                });
                setRemoving(null);
              }}>
              {t("team.removeConfirm")}
            </button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}
