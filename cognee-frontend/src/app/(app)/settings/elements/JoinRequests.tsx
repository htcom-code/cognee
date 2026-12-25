"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_KEY } from "@/modules/accounts/useAccount";
import { acceptRequest, getTeamRequests, rejectRequest, setTeamAccepts, type TeamRequest } from "@/modules/accounts/accounts";
import { TEAMS_KEY } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle, primaryButtonStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import DecisionDialog from "./DecisionDialog";

/** Who asks to join the team, and whether people can. For its owner and admins. */
export default function JoinRequests({ teamId }: { teamId: string }): ReactElement | null {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const locale = useLocale();
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const [deciding, setDeciding] = useState<{ request: TeamRequest; accepts: boolean } | null>(null);
  const [access, setAccess] = useState<"read" | "write">("write");
  const { data, isError } = useQuery({
    queryKey: [...ACCOUNT_KEY, "team-requests", teamId],
    queryFn: () => getTeamRequests(teamId, localInstance),
    retry: false,
  });
  const change = useMutation({
    mutationFn: ({ action }: { action: () => Promise<void>; done: string }) => action(),
    onSuccess: (_, { done }) => notifySuccess(t("members.updated"), done),
    onError: (error) => notifyError(t("members.notUpdated"), error, tErr),
    // The number in the menu, the members and the history change with it.
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY }),
      queryClient.invalidateQueries({ queryKey: TEAMS_KEY }),
    ]),
  });

  if (isError) return <section className={styles.card}><p className={styles.subtitle} role="alert">{t("requests.failed")}</p></section>;
  if (!data) return null;

  return (
    <section className={styles.card}>
      <h2>{t("requests.title")}</h2>
      <label className={`flex items-center gap-2 ${styles.field}`} style={{ fontSize: 14 }}>
        <input type="checkbox" checked={data.accepts} disabled={change.isPending}
          onChange={(event) => {
            const accepts = event.target.checked;
            change.mutate({
              action: () => setTeamAccepts(teamId, accepts, localInstance),
              done: t(accepts ? "requests.opened" : "requests.closed"),
            });
          }} />
        {t("requests.accept")}
      </label>
      <p className={styles.subtitle}>{t(data.accepts ? "requests.acceptNote" : "requests.offNote")}</p>
      {data.requests.length === 0 ? (
        data.accepts && <p className={`${styles.subtitle} ${styles.field}`}>{t("requests.none")}</p>
      ) : (
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("members.person")}</th>
                <th scope="col">{t("requests.message")}</th>
                <th scope="col">{t("requests.since")}</th>
                <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {data.requests.map((request) => (
                <tr key={request.id}>
                  <td>{request.name}</td>
                  <td style={{ overflowWrap: "anywhere" }}>{request.message}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(request.createdAt).toLocaleString(locale)}</td>
                  <td>
                    <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
                      <button type="button" style={{ ...primaryButtonStyle, whiteSpace: "nowrap" }} disabled={change.isPending}
                        aria-label={t("requests.acceptOf", { email: request.name })} onClick={() => setDeciding({ request, accepts: true })}>
                        {t("requests.acceptOne")}
                      </button>
                      <button type="button" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={change.isPending}
                        aria-label={t("requests.rejectOf", { email: request.name })} onClick={() => setDeciding({ request, accepts: false })}>
                        {t("decision.reject")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {deciding?.accepts && (
        <DecisionDialog title={t("requests.acceptQuestion", { email: deciding.request.name })} note={t("requests.acceptHint")}
          confirm={t("requests.acceptOne")} onClose={() => setDeciding(null)}
          onConfirm={(reason) => change.mutate({
            action: () => acceptRequest(teamId, deciding.request.id, access, reason, localInstance),
            done: t("members.added", { email: deciding.request.name }),
          })}>
          <select aria-label={t("members.access")} style={selectStyle} value={access}
            onChange={(event) => setAccess(event.target.value as "read" | "write")}>
            <option value="read">{t("levels.read")}</option>
            <option value="write">{t("levels.write")}</option>
          </select>
        </DecisionDialog>
      )}
      {deciding && !deciding.accepts && (
        <DecisionDialog title={t("requests.rejectQuestion", { email: deciding.request.name })} note={t("requests.rejectHint")}
          confirm={t("decision.reject")} onClose={() => setDeciding(null)}
          onConfirm={(reason) => change.mutate({
            action: () => rejectRequest(teamId, deciding.request.id, reason, localInstance),
            done: t("requests.rejected", { email: deciding.request.name }),
          })} />
      )}
    </section>
  );
}
