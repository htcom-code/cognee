"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { useMutation } from "@tanstack/react-query";
import AccountsWidget from "@/app/(app)/settings/elements/AccountsWidget";
import CreateTeam from "@/app/(app)/settings/elements/CreateTeam";
import LanguageWidget from "@/app/(app)/settings/elements/LanguageWidget";
import MyTeamRequests from "@/app/(app)/settings/elements/MyTeamRequests";
import styles from "@/app/(app)/settings/SettingsPage.module.css";
import { askForApproval, type Account } from "@/modules/accounts/accounts";
import { useAccount } from "@/modules/accounts/useAccount";
import { selectTeam } from "@/modules/permissions/teams";
import { useMyTeams } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { inputStyle, primaryButtonStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifyError } from "@/utils/notifyError";
import reloadPage from "@/utils/reloadPage";
import { withBasePath } from "@/utils/withBasePath";

/** In place of the app for somebody who waits for approval, was rejected, or is in no team. */
export default function AccountGate({ account: initial }: { account: Account }): ReactElement {
  const t = useTranslations("gate");
  const { data: account = initial } = useAccount();
  // Approved, or let into a team, while the page was open.
  const changed = account.status !== initial.status || account.teamId !== initial.teamId;
  useEffect(() => {
    if (changed) reloadPage();
  }, [changed]);
  const state = account.status === "approved" ? "noTeam" : account.status === "rejected" ? "rejected" : "waiting";

  return (
    <main className={styles.page} style={{ maxWidth: 760, minHeight: "100vh" }}>
      <header className={styles.header}>
        <h1>{t(`${state}.title`)}</h1>
        <p>{t(`${state}.note`)}</p>
      </header>
      <div className={styles.stack}>
        <section className={styles.card}>
          <p className={styles.subtitle}>{t("signedInAs", { email: account.email })}</p>
          {account.reason && state !== "noTeam" && <p className={`${styles.subtitle} ${styles.field}`}>{t("reason", { reason: account.reason })}</p>}
          {state === "rejected" && <AskAgain />}
          <a className={styles.logout} href={withBasePath("/local-signout")}>{t("logOut")}</a>
        </section>
        {state === "noTeam" && <OwnTeams isAdministrator={account.isAdministrator} />}
        {state !== "rejected" && <MyTeamRequests />}
        {account.isAdministrator && <AccountsWidget />}
        <LanguageWidget />
      </div>
    </main>
  );
}

/** The teams to choose from, for somebody who left the one they worked in or creates the first. There is no header yet. */
function OwnTeams({ isAdministrator }: { isAdministrator: boolean }): ReactElement | null {
  const t = useTranslations("settings.team");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const { data: teams } = useMyTeams();
  const choose = useMutation({
    mutationFn: (teamId: string) => selectTeam(teamId, localInstance),
    onSuccess: reloadPage,
    onError: (error) => notifyError(t("teamUnchanged"), error, tErr),
  });
  if (!isAdministrator && !teams?.length) return null;
  return (
    <section className={styles.card}>
      <h2>{t("mine")}</h2>
      {teams && teams.length > 0 && (
        <>
          <p className={styles.subtitle}>{t("workingInNote")}</p>
          <div className={styles.field}>
            <select aria-label={t("workingIn")} style={selectStyle} value="" disabled={choose.isPending} onChange={(event) => choose.mutate(event.target.value)}>
              <option value="" disabled>{t("chooseTeam")}</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>
        </>
      )}
      <CreateTeam select onCreated={reloadPage} />
    </section>
  );
}

function AskAgain(): ReactElement {
  const t = useTranslations("gate");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const [message, setMessage] = useState("");
  const ask = useMutation({
    mutationFn: () => askForApproval(message.trim() || null, localInstance),
    onSuccess: reloadPage,
    onError: (error) => notifyError(t("notAsked"), error, tErr),
  });
  function submit(event: FormEvent): void {
    event.preventDefault();
    ask.mutate();
  }
  return (
    <form className={`flex items-center gap-2 ${styles.field}`} onSubmit={submit}>
      <input aria-label={t("message")} placeholder={t("message")} style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={message}
        onChange={(event) => setMessage(event.target.value)} />
      <button type="submit" style={{ ...primaryButtonStyle, whiteSpace: "nowrap" }} disabled={ask.isPending}>{t("askAgain")}</button>
    </form>
  );
}
