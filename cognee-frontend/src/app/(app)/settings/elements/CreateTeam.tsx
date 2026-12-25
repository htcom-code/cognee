"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation } from "@tanstack/react-query";
import { createTeam } from "@/modules/permissions/teams";
import { useMyTeams } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { useLocalUser } from "@/modules/users/useLocalUser";
import { ghostButtonStyle, inputStyle } from "@/ui/elements/panelTokens";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";

interface CreateTeamProps {
  /** Whether the user works in the new team from now on. */
  select: boolean;
  onCreated: (teamId: string) => void;
}

/** A form for a new team, or who creates them for somebody who may not. */
export default function CreateTeam({ select, onCreated }: CreateTeamProps): ReactElement | null {
  const t = useTranslations("settings.team");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const { data: user } = useLocalUser();
  const { data: teams } = useMyTeams();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: (teamName: string) => createTeam(teamName, select, localInstance),
    onSuccess: onCreated,
    onError: (error) => notifyError(t("notCreated"), error, tErr),
  });

  if (!user || !teams) return null;
  // As the server decides it: whoever manages a team already, and the server's administrator.
  if (!user.is_superuser && !teams.some(({ access }) => access === "admin")) {
    return <p className={`${styles.subtitle} ${styles.field}`}>{t("whoCreates")}</p>;
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (name.trim()) create.mutate(name.trim());
  }

  return (
    <div className={styles.section}>
      <h3 className={styles.label}>{t("newTeam")}</h3>
      <form className="flex items-center gap-2" onSubmit={submit}>
        <input required aria-label={t("newTeamName")} placeholder={t("teamName")} style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={name}
          onChange={(event) => setName(event.target.value)} />
        <button type="submit" style={ghostButtonStyle} disabled={create.isPending}>{t("createTeam")}</button>
      </form>
    </div>
  );
}
