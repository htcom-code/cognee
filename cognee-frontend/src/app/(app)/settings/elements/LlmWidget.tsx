"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTeamLlm, setTeamLlm, type LlmModel, type TeamLlmChoice } from "@/modules/permissions/teamSettings";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { selectStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import ManagersOnly from "./ManagersOnly";
import { TEAMS_KEY } from "./useTeamCapabilities";

const USES = ["analysis", "answers"] as const;

function nameOf({ provider, model }: LlmModel): string {
  return `${provider} · ${model}`;
}

/** The models that read the team's documents and answer its questions. */
export default function LlmWidget(): ReactElement {
  return <ManagersOnly>{(teamId) => <Models teamId={teamId} />}</ManagersOnly>;
}

function Models({ teamId }: { teamId: string }): ReactElement | null {
  const t = useTranslations("settings.llm");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const queryKey = [...TEAMS_KEY, teamId, "llm"];
  const { data: llm, isError } = useQuery({ queryKey, queryFn: () => getTeamLlm(teamId, localInstance), retry: false });
  const change = useMutation({
    mutationFn: (choice: TeamLlmChoice) => setTeamLlm(teamId, choice, localInstance),
    onSuccess: () => notifySuccess(t("changed"), t("changedNote")),
    onError: (error) => notifyError(t("notChanged"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (isError) return <section className={styles.card}><p className={styles.subtitle} role="alert">{t("failed")}</p></section>;
  if (!llm) return null;

  return (
    <>
      <section className={styles.card}>
        <h2>{t("models")}</h2>
        <p className={styles.subtitle}>{t(llm.choices.length ? "modelsNote" : "noChoices")}</p>
        {USES.map((use) => {
          const chosen = llm[use];
          const isOffered = chosen === null || llm.choices.some((choice) => choice.id === chosen);
          return (
            <div key={use} className={styles.section}>
              <h3 className={styles.label}>{t(`${use}.title`)}</h3>
              <p className={styles.subtitle}>{t(`${use}.note`)}</p>
              <div className={styles.field}>
                <select aria-label={t(`${use}.title`)} style={{ ...selectStyle, maxWidth: "100%" }} value={chosen ?? ""} disabled={change.isPending}
                  onChange={(event) => change.mutate({ analysis: llm.analysis, answers: llm.answers, [use]: event.target.value || null })}>
                  <option value="">{t("serverModel", { model: nameOf(llm.server[use]) })}</option>
                  {llm.choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>{`${choice.label} (${nameOf(choice)})`}</option>
                  ))}
                  {!isOffered && <option value={chosen ?? ""} disabled>{t("unavailable", { id: chosen ?? "" })}</option>}
                </select>
                {!isOffered && <p className={styles.warning} role="alert">{t("unavailableNote")}</p>}
              </div>
            </div>
          );
        })}
      </section>
      <section className={styles.card}>
        <h2>{t("fixed.title")}</h2>
        <p className={styles.subtitle}>{t("fixed.note")}</p>
        <dl className={`${styles.facts} ${styles.field}`}>
          <dt>{t("fixed.media")}</dt>
          <dd>{nameOf(llm.server.other)}</dd>
          <dt>{t("fixed.embedding")}</dt>
          <dd>{nameOf(llm.server.embedding)}</dd>
          <dt>{t("fixed.responses")}</dt>
          <dd>{t("fixed.responsesNote")}</dd>
        </dl>
        <p className={`${styles.subtitle} ${styles.field}`}>{t("fixed.embeddingNote")}</p>
      </section>
    </>
  );
}
