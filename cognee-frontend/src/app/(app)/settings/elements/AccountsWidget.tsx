"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_KEY, useAccount } from "@/modules/accounts/useAccount";
import { decideAccount, getPeople, setAdministrator, type AccountDecision, type Person } from "@/modules/accounts/accounts";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle, primaryButtonStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import DecisionDialog from "./DecisionDialog";
import HistoryCard from "./HistoryCard";
import SystemAccounts from "./SystemAccounts";

type Deciding = { person: Person; decision: AccountDecision | "name" };

/** The people of the server: who waits for approval, and who administers it. */
export default function AccountsWidget(): ReactElement | null {
  const t = useTranslations("settings");
  const { data: account } = useAccount();
  if (!account) return null;
  if (!account.isAdministrator || !account.approvalRequired) {
    return <section className={styles.card}><p className={styles.subtitle}>{t("accounts.administratorsOnly")}</p></section>;
  }
  return (
    <>
      <People />
      <SystemAccounts />
      <HistoryCard teamId={null} />
    </>
  );
}

function People(): ReactElement | null {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const locale = useLocale();
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const { data, isError } = useQuery({ queryKey: [...ACCOUNT_KEY, "people"], queryFn: () => getPeople(localInstance), retry: false });
  const change = useMutation({
    mutationFn: ({ action }: { action: () => Promise<void>; done: string }) => action(),
    onSuccess: (_, { done }) => notifySuccess(t("accounts.changed"), done),
    onError: (error) => notifyError(t("accounts.notChanged"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY }),
  });

  if (isError) return <section className={styles.card}><p className={styles.subtitle} role="alert">{t("accounts.failed")}</p></section>;
  if (!data) return null;
  const waiting = data.people.filter(({ status }) => status === "waiting");
  const others = data.people.filter(({ status }) => status !== "waiting");
  const isLast = data.people.filter(({ isAdministrator }) => isAdministrator).length === 1;

  function button(person: Person, decision: Deciding["decision"], style = ghostButtonStyle): ReactElement {
    return (
      <button type="button" style={{ ...style, whiteSpace: "nowrap" }} disabled={change.isPending}
        aria-label={t(`accounts.of.${decision}`, { email: person.email })} onClick={() => setDeciding({ person, decision })}>
        {t(`accounts.do.${decision}`)}
      </button>
    );
  }

  function confirm({ person, decision }: Deciding, reason: string | null): void {
    change.mutate({
      action: () => decision === "name" ? setAdministrator(person.id, true, localInstance) : decideAccount(person, decision, reason, localInstance),
      done: t(`accounts.done.${decision}`, { email: person.email }),
    });
  }

  return (
    <>
      <section className={styles.card}>
        <h2>{t("accounts.waiting")}</h2>
        <p className={styles.subtitle}>{t("accounts.waitingNote")}</p>
        {waiting.length === 0 ? <p className={`${styles.subtitle} ${styles.field}`}>{t("accounts.nobodyWaits")}</p> : (
          <div className={`${styles.scroll} ${styles.field}`}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t("members.person")}</th>
                  <th scope="col">{t("accounts.teams")}</th>
                  <th scope="col">{t("requests.message")}</th>
                  <th scope="col">{t("requests.since")}</th>
                  <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((person) => (
                  <tr key={person.id}>
                    <td>{person.email}</td>
                    <td>{person.requestedTeams.join(", ")}</td>
                    <td style={{ overflowWrap: "anywhere" }}>{person.message}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{person.since && new Date(person.since).toLocaleString(locale)}</td>
                    <td>
                      <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
                        {button(person, "approve", primaryButtonStyle)}
                        {button(person, "reject")}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className={styles.card}>
        <h2>{t("accounts.people")}</h2>
        <p className={styles.subtitle}>{t("accounts.administratorNote")}</p>
        {data.datasetsWithoutTeam > 0 && <p className={styles.warning}>{t("accounts.datasetsWithoutTeam", { count: data.datasetsWithoutTeam })}</p>}
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("members.person")}</th>
                <th scope="col">{t("accounts.status")}</th>
                <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {others.map((person) => (
                <tr key={person.id}>
                  <td>{person.email}</td>
                  <td>{person.isAdministrator ? t("accounts.administrator") : t(`accounts.states.${person.status}`)}</td>
                  <td>
                    <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
                      {person.status === "rejected" && button(person, "approve")}
                      {person.status === "approved" && !person.isAdministrator && button(person, "name")}
                      {person.isAdministrator && !isLast && (
                        <button type="button" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={change.isPending}
                          aria-label={t("accounts.unnameOf", { email: person.email })}
                          onClick={() => change.mutate({ action: () => setAdministrator(person.id, false, localInstance), done: t("accounts.unnamed", { email: person.email }) })}>
                          {t("accounts.unname")}
                        </button>
                      )}
                      {person.status === "approved" && !(person.isAdministrator && isLast) && button(person, "block")}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {deciding && (
        <DecisionDialog title={t(`accounts.question.${deciding.decision}`, { email: deciding.person.email })}
          note={t(`accounts.hint.${deciding.decision}`)} confirm={t(`accounts.do.${deciding.decision}`)} asksReason={deciding.decision !== "name"}
          onClose={() => setDeciding(null)} onConfirm={(reason) => confirm(deciding, reason)} />
      )}
    </>
  );
}
