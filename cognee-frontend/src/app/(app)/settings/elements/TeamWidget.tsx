"use client";

import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getMyCapabilities, setWorkspaceAdmin } from "@/modules/permissions/workspaceAdmins";
import { NO_CAPABILITIES, toWorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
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

const TEAMS_KEY = ["settings-teams"] as const;

function roleOf(member: TeamMember): string {
  if (member.isOwner) return "Owner";
  return member.isAdmin ? "Admin" : "Member";
}

/** The team the user works in: choose or create one and, for who may, manage its people. */
export default function TeamWidget(): ReactElement {
  const { localInstance } = useCogniInstance();
  const { tenant } = useTenant();
  const queryClient = useQueryClient();
  const teamId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;
  const [newTeam, setNewTeam] = useState("");
  const [newMember, setNewMember] = useState("");
  const [removing, setRemoving] = useState<TeamMember | null>(null);

  const teams = useQuery({ queryKey: TEAMS_KEY, queryFn: () => getMyTeams(localInstance), retry: false });
  const { data: can = NO_CAPABILITIES } = useQuery({
    queryKey: [...TEAMS_KEY, teamId, "capabilities"],
    queryFn: async () => toWorkspaceCapabilities(await getMyCapabilities(teamId ?? "", localInstance)),
    enabled: teamId !== null,
    retry: false,
  });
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
    onError: (error) => notifyFailure("Team not changed", error),
  });
  const changeMembers = useMutation({
    mutationFn: ({ change }: { change: () => Promise<void>; done: string }) => change(),
    onSuccess: (_, { done }) => notifySuccess("Team updated", done),
    onError: (error) => notifyFailure("Team not updated", error),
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
      { change: () => addTeamMember(teamId, email, localInstance), done: `${email} was added.` },
      { onSuccess: () => setNewMember("") },
    );
  }

  return (
    <section className={`${styles.card} ${styles.wide}`} aria-labelledby="team-heading">
      <h2 id="team-heading">Team</h2>
      <p className={styles.subtitle}>
        People in a team can share datasets with each other. A dataset stays private until its owner shares it.
      </p>

      <div className={styles.section}>
        <h3 className={styles.label}>Working in</h3>
        {teams.isError ? (
          <p className={styles.subtitle} role="alert">Your teams could not be loaded.</p>
        ) : (
          <select aria-label="Working in" style={selectStyle} value={teamId ?? ""} disabled={busy || !teams.data}
            onChange={(event) => {
              const next = event.target.value || null;
              changeTeam.mutate(() => selectTeam(next, localInstance));
            }}>
            <option value="">Personal (no team)</option>
            {(teams.data ?? []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        )}
      </div>

      {teamId !== null && (
        <div className={styles.section}>
          <h3 className={styles.label}>Members</h3>
          {!can.canManageUsers && <p className={styles.subtitle}>The owner and admins of the team manage its members.</p>}
          {members.isError && <p className={styles.subtitle} role="alert">The members could not be loaded.</p>}
          {members.data && (
            <ul style={{ listStyle: "none", margin: "0 0 12px", padding: 0, border: `1px solid ${BORDER_SOFT}`, borderRadius: 10 }}>
              {members.data.map((member, index) => (
                <li key={member.id} className="flex items-center gap-3"
                  style={{ padding: "10px 14px", borderTop: index === 0 ? "none" : `1px solid ${BORDER_SOFT}` }}>
                  <span className="flex-1 min-w-0 truncate" style={{ fontSize: 14, color: TEXT }}>{member.email}</span>
                  <span style={{ fontSize: 12, color: TEXT_FAINT }}>{roleOf(member)}</span>
                  {!member.isOwner && can.canManageAdmins && (
                    <button type="button" style={ghostButtonStyle} disabled={busy}
                      aria-label={`${member.isAdmin ? "Remove admin from" : "Make admin"} ${member.email}`}
                      onClick={() => changeMembers.mutate({
                        change: () => setWorkspaceAdmin(member.id, teamId, !member.isAdmin, localInstance),
                        done: `${member.email} is now ${member.isAdmin ? "a member" : "an admin"}.`,
                      })}>
                      {member.isAdmin ? "Remove admin" : "Make admin"}
                    </button>
                  )}
                  {!member.isOwner && (
                    <button type="button" style={ghostButtonStyle} disabled={busy}
                      aria-label={`Remove ${member.email}`} onClick={() => setRemoving(member)}>
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {can.canManageUsers && (
            <form className="flex items-center gap-2" onSubmit={submitMember}>
              <input type="email" required aria-label="Email address to add" placeholder="name@example.com"
                style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newMember}
                onChange={(event) => setNewMember(event.target.value)} />
              <button type="submit" style={primaryButtonStyle} disabled={busy}>Add member</button>
            </form>
          )}
        </div>
      )}

      <div className={styles.section}>
        <h3 className={styles.label}>New team</h3>
        <form className="flex items-center gap-2" onSubmit={submitTeam}>
          <input required aria-label="Name of the new team" placeholder="Team name"
            style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newTeam}
            onChange={(event) => setNewTeam(event.target.value)} />
          <button type="submit" style={ghostButtonStyle} disabled={busy}>Create team</button>
        </form>
      </div>

      {removing && teamId !== null && (
        <ModalShell onClose={() => setRemoving(null)} label={`Remove ${removing.email}`}>
          <h2 style={modalTitleStyle}>Remove {removing.email}?</h2>
          <p style={modalHintStyle}>
            They lose access to everything shared with them in this team. Datasets they created stay in it.
          </p>
          <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
            <button type="button" style={ghostButtonStyle} onClick={() => setRemoving(null)}>Cancel</button>
            <button type="button" style={primaryButtonStyle}
              onClick={() => {
                changeMembers.mutate({
                  change: () => removeTeamMember(teamId, removing.id, localInstance),
                  done: `${removing.email} was removed.`,
                });
                setRemoving(null);
              }}>
              Remove from team
            </button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}
