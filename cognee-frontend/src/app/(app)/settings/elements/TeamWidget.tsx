"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation } from "@tanstack/react-query";
import { createTeam, selectTeam } from "@/modules/permissions/teams";
import { useAccount } from "@/modules/accounts/useAccount";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { useLocalUser } from "@/modules/users/useLocalUser";
import { ghostButtonStyle, inputStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifyError } from "@/utils/notifyError";
import reloadPage from "@/utils/reloadPage";
import styles from "../SettingsPage.module.css";
import TeamShares from "./TeamShares";
import { useMyTeams } from "./useMyTeams";
import { useTeam } from "./useTeam";

/** The team the user works in: choose one, or create one. Its owner and admins see what all of it shares. */
export default function TeamWidget(): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const { teamId, can } = useTeam();
  const { data: user } = useLocalUser();
  const [newTeam, setNewTeam] = useState("");
  const teams = useMyTeams();
  // Such a server has no space outside of teams.
  const teamsOnly = useAccount().data?.approvalRequired === true;
  // As the server decides it: whoever manages a team already, and the server's administrator.
  const mayCreate = user?.is_superuser === true || (teams.data ?? []).some((team) => team.access === "admin");

  // Everything on screen belongs to the team being worked in, so a change of team starts over.
  const changeTeam = useMutation({
    mutationFn: (change: () => Promise<void>) => change(),
    onSuccess: reloadPage,
    onError: (error) => notifyError(t("team.teamUnchanged"), error, tErr),
  });

  function submitTeam(event: FormEvent): void {
    event.preventDefault();
    const name = newTeam.trim();
    if (name) changeTeam.mutate(() => createTeam(name, localInstance));
  }

  return (
    <>
      <section className={styles.card}>
        <h2>{t("team.workingIn")}</h2>
        <p className={styles.subtitle}>{t("team.workingInNote")}</p>
        <div className={styles.field}>
          {teams.isError ? (
            <p className={styles.subtitle} role="alert">{t("team.teamsFailed")}</p>
          ) : (
            <select aria-label={t("team.workingIn")} style={selectStyle} value={teamId ?? ""} disabled={changeTeam.isPending || !teams.data}
              onChange={(event) => {
                const next = event.target.value || null;
                changeTeam.mutate(() => selectTeam(next, localInstance));
              }}>
              {(!teamsOnly || teamId === null) && <option value="" disabled={teamsOnly}>{t(teamsOnly ? "team.chooseTeam" : "noTeam")}</option>}
              {(teams.data ?? []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          )}
        </div>

        {mayCreate && (
          <div className={styles.section}>
            <h3 className={styles.label}>{t("team.newTeam")}</h3>
            <form className="flex items-center gap-2" onSubmit={submitTeam}>
              <input required aria-label={t("team.newTeamName")} placeholder={t("team.teamName")}
                style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newTeam}
                onChange={(event) => setNewTeam(event.target.value)} />
              <button type="submit" style={ghostButtonStyle} disabled={changeTeam.isPending}>{t("team.createTeam")}</button>
            </form>
          </div>
        )}
        {!mayCreate && teams.data && user && <p className={`${styles.subtitle} ${styles.field}`}>{t("team.whoCreates")}</p>}
      </section>
      {teamId !== null && can.canManageUsers && <TeamShares teamId={teamId} />}
    </>
  );
}
