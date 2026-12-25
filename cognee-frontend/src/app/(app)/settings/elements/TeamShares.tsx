"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTeamMembers } from "@/modules/permissions/teams";
import { getTeamShares, setShare, type TeamShare } from "@/modules/permissions/teamShares";
import { TEAMS_KEY } from "@/modules/permissions/useMyTeams";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";

/** What is shared with everybody in the team, whoever shared it, for the owner and admins to end. */
export default function TeamShares({ teamId }: { teamId: string }): ReactElement {
  const t = useTranslations("settings");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const sharesKey = [...TEAMS_KEY, teamId, "shares"];
  const shares = useQuery({ queryKey: sharesKey, queryFn: () => getTeamShares(teamId, localInstance), retry: false });
  const members = useQuery({ queryKey: [...TEAMS_KEY, teamId, "members"], queryFn: () => getTeamMembers(teamId, localInstance), retry: false });
  const end = useMutation({
    mutationFn: (share: TeamShare) => setShare(teamId, share.id, [], localInstance),
    onSuccess: (_, { name }) => notifySuccess(t("shares.ended"), t("shares.endedNote", { name })),
    onError: (error) => notifyError(t("shares.notEnded"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sharesKey }),
  });
  // Somebody who left the team still owns the datasets they made in it.
  const ownerOf = (share: TeamShare) => members.data?.find(({ id }) => id === share.ownerId)?.email ?? t("shares.notInTeam");

  return (
    <section className={styles.card}>
      <h2>{t("shares.title")}</h2>
      <p className={styles.subtitle}>{t("shares.note")}</p>
      {shares.isError && <p className={styles.subtitle} role="alert">{t("shares.failed")}</p>}
      {shares.data?.length === 0 && <p className={`${styles.subtitle} ${styles.field}`}>{t("shares.none")}</p>}
      {shares.data && shares.data.length > 0 && (
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("shares.dataset")}</th>
                <th scope="col">{t("shares.owner")}</th>
                <th scope="col">{t("shares.everybodyMay")}</th>
                <th scope="col"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {shares.data.map((share) => (
                <tr key={share.id}>
                  <td>{share.name}</td>
                  <td>{members.isSuccess && ownerOf(share)}</td>
                  <td>{share.permissions.map((permission) => t(`shares.permissions.${permission}`)).join(", ")}</td>
                  <td style={{ textAlign: "right" }}>
                    <button type="button" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={end.isPending}
                      aria-label={t("shares.endOf", { name: share.name })} onClick={() => end.mutate(share)}>
                      {t("shares.end")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
