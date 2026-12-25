"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_KEY } from "@/modules/accounts/useAccount";
import { getJoinableTeams, getMyRequests, requestTeams, withdrawRequest } from "@/modules/accounts/accounts";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle, inputStyle, primaryButtonStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";

/** The signed-in person's requests to join teams: ask for several at once, and see the answers. */
export default function MyTeamRequests(): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const locale = useLocale();
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const requests = useQuery({ queryKey: [...ACCOUNT_KEY, "mine"], queryFn: () => getMyRequests(localInstance), retry: false });
  const joinable = useQuery({ queryKey: [...ACCOUNT_KEY, "teams"], queryFn: () => getJoinableTeams(localInstance), retry: false });
  const change = useMutation({
    mutationFn: ({ action }: { action: () => Promise<void>; done: string }) => action(),
    onSuccess: (_, { done }) => notifySuccess(t("myRequests.title"), done),
    onError: (error) => notifyError(t("myRequests.notSent"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY }),
  });
  // Two teams may have the same name, so it is the id that tells what was asked already.
  const waiting = new Set((requests.data ?? []).filter(({ state }) => state === "waiting").map(({ teamId }) => teamId));
  const teams = (joinable.data ?? []).filter(({ id }) => !waiting.has(id));

  function submit(event: FormEvent): void {
    event.preventDefault();
    change.mutate(
      { action: () => requestTeams([...chosen], message.trim() || null, localInstance), done: t("myRequests.sent") },
      { onSuccess: () => { setChosen(new Set()); setMessage(""); } },
    );
  }

  function toggle(id: string): void {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }

  return (
    <section className={styles.card}>
      <h2>{t("myRequests.title")}</h2>
      <p className={styles.subtitle}>{t("myRequests.note")}</p>
      {(requests.isError || joinable.isError) && <p className={styles.subtitle} role="alert">{t("requests.failed")}</p>}
      {requests.data && requests.data.length > 0 && (
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("account.team")}</th>
                <th scope="col">{t("myRequests.state")}</th>
                <th scope="col">{t("requests.since")}</th>
                <th scope="col">{t("myRequests.answer")}</th>
                <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {requests.data.map((request) => (
                <tr key={request.id}>
                  <td>{request.name}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{t(`myRequests.states.${request.state}`)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(request.createdAt).toLocaleDateString(locale)}</td>
                  <td style={{ overflowWrap: "anywhere" }}>{request.reason}</td>
                  <td style={{ textAlign: "right" }}>
                    {request.state === "waiting" && (
                      <button type="button" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={change.isPending}
                        aria-label={t("myRequests.withdrawOf", { team: request.name })}
                        onClick={() => change.mutate({ action: () => withdrawRequest(request.id, localInstance), done: t("myRequests.withdrawn") })}>
                        {t("myRequests.withdraw")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {joinable.data && (teams.length === 0 ? (
        <p className={`${styles.subtitle} ${styles.field}`}>{t("myRequests.noTeams")}</p>
      ) : (
        <form className={`flex flex-col gap-2 ${styles.section}`} onSubmit={submit}>
          <fieldset className="flex flex-col gap-2" style={{ border: "none", padding: 0, margin: 0 }}>
            <legend className={styles.label}>{t("myRequests.choose")}</legend>
            {teams.map((team) => (
              <label key={team.id} className="flex items-center gap-2" style={{ fontSize: 14 }}>
                <input type="checkbox" checked={chosen.has(team.id)} onChange={() => toggle(team.id)} />
                {team.name}
              </label>
            ))}
          </fieldset>
          <input aria-label={t("myRequests.message")} placeholder={t("myRequests.message")} style={inputStyle} value={message}
            onChange={(event) => setMessage(event.target.value)} />
          <button type="submit" style={{ ...primaryButtonStyle, alignSelf: "flex-start" }} disabled={change.isPending || chosen.size === 0}>
            {t("myRequests.send")}
          </button>
        </form>
      ))}
    </section>
  );
}
