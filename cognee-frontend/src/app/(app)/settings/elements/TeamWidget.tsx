"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createTeam, getMyTeams, selectTeam } from "@/modules/permissions/teams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle, inputStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifyError } from "@/utils/notifyError";
import reloadPage from "@/utils/reloadPage";
import styles from "../SettingsPage.module.css";
import { useTeam } from "./useTeam";
import { TEAMS_KEY } from "./useTeamCapabilities";

/** The team the user works in: choose one, or create one. */
export default function TeamWidget(): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const { teamId } = useTeam();
  const [newTeam, setNewTeam] = useState("");
  const teams = useQuery({ queryKey: TEAMS_KEY, queryFn: () => getMyTeams(localInstance), retry: false });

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
            <option value="">{t("noTeam")}</option>
            {(teams.data ?? []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        )}
      </div>

      <div className={styles.section}>
        <h3 className={styles.label}>{t("team.newTeam")}</h3>
        <form className="flex items-center gap-2" onSubmit={submitTeam}>
          <input required aria-label={t("team.newTeamName")} placeholder={t("team.teamName")}
            style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={newTeam}
            onChange={(event) => setNewTeam(event.target.value)} />
          <button type="submit" style={ghostButtonStyle} disabled={changeTeam.isPending}>{t("team.createTeam")}</button>
        </form>
      </div>
    </section>
  );
}
