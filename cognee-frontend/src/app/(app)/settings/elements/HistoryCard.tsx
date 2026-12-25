"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactElement } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type en from "@/i18n/messages/en.json";
import { ACCOUNT_KEY } from "@/modules/accounts/useAccount";
import { getHistory, type HistoryEvent } from "@/modules/accounts/accounts";
import { MCP_SCOPES } from "@/modules/permissions/teamSettings";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { ghostButtonStyle } from "@/ui/elements/panelTokens";
import styles from "../SettingsPage.module.css";

const PAGE = 20;
type ActionName = keyof typeof en["settings"]["history"]["actions"];

/** Who asked and who decided, of a team or with null of the whole server. Nobody can change it. */
export default function HistoryCard({ teamId }: { teamId: string | null }): ReactElement {
  const t = useTranslations("settings");
  const locale = useLocale();
  const { localInstance } = useCogniInstance();
  const [offset, setOffset] = useState(0);
  const history = useQuery({
    // Below the account's key, so that every decision refreshes it.
    queryKey: [...ACCOUNT_KEY, "history", teamId, offset],
    queryFn: () => getHistory(teamId, PAGE, offset, localInstance),
    placeholderData: keepPreviousData,
    retry: false,
  });

  function describe(event: HistoryEvent): string {
    const known = t.has(`history.actions.${event.action as ActionName}`);
    const action = known ? t(`history.actions.${event.action as ActionName}`) : event.action;
    const access = MCP_SCOPES.find((scope) => scope === event.access);
    const level = access ? ` (${t(`levels.${access}`)})` : event.access === "default" ? ` (${t("members.mcpDefaultOnly")})` : "";
    return action + level;
  }

  return (
    <section className={styles.card}>
      <h2>{t("history.title")}</h2>
      <p className={styles.subtitle}>{t(teamId === null ? "history.serverNote" : "history.teamNote")}</p>
      {history.isError && <p className={styles.subtitle} role="alert">{t("history.failed")}</p>}
      {history.data?.total === 0 && <p className={`${styles.subtitle} ${styles.field}`}>{t("history.none")}</p>}
      {history.data && history.data.events.length > 0 && (
        <div className={`${styles.scroll} ${styles.field}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("history.when")}</th>
                <th scope="col">{t("history.what")}</th>
                <th scope="col">{t("members.person")}</th>
                {teamId === null && <th scope="col">{t("account.team")}</th>}
                <th scope="col">{t("history.by")}</th>
                <th scope="col">{t("history.reason")}</th>
              </tr>
            </thead>
            <tbody>
              {history.data.events.map((event) => (
                <tr key={event.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(event.createdAt).toLocaleString(locale)}</td>
                  <td>{describe(event)}</td>
                  <td>{event.userEmail}</td>
                  {teamId === null && <td>{event.team}</td>}
                  <td>{event.actorEmail ?? t("history.server")}{event.via === "mcp" && " (MCP)"}</td>
                  <td style={{ overflowWrap: "anywhere" }}>{event.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history.data && history.data.total > PAGE && (
        <div className={`flex items-center gap-2 ${styles.field}`}>
          <button type="button" style={ghostButtonStyle} disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}>{t("history.newer")}</button>
          <button type="button" style={ghostButtonStyle} disabled={offset + PAGE >= history.data.total} onClick={() => setOffset(offset + PAGE)}>{t("history.older")}</button>
          <span className={styles.subtitle}>{t("history.range", { from: offset + 1, to: offset + history.data.events.length, total: history.data.total })}</span>
        </div>
      )}
    </section>
  );
}
