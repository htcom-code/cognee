"use client";

import { useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CALLS_PER_PAGE, getCalls, type Call, type CallDataset, type CallFilters, type CallSource } from "@/modules/activity/getCalls";
import { getTeamMembers } from "@/modules/permissions/teams";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { cardStyle, ghostButtonStyle, pageTitleStyle, selectStyle } from "@/ui/elements/panelTokens";
import { formatDateTime, formatDuration } from "@/utils/formatDate";
import type { Translator } from "@/i18n/types";
import type en from "@/i18n/messages/en.json";
import styles from "./CallLog.module.css";

const PERIODS = [
  { label: "day", hours: 24 },
  { label: "week", hours: 24 * 7 },
  { label: "month", hours: 24 * 30 },
  { label: "all", hours: null },
] as const;

const SOURCES: readonly CallSource[] = ["web", "mcp", "api"];

const COLUMNS = ["time", "person", "team", "source", "action", "dataset", "target", "result", "duration"] as const;

function isSource(value: string): value is CallSource {
  return (SOURCES as readonly string[]).includes(value);
}

/** Actions are the server's names, MCP tools included; one without a text reads "share_dataset" → "Share dataset". */
function actionLabel(action: string, t: Translator<"activity">): string {
  const key = `actions.${action as keyof typeof en["activity"]["actions"]}` as const;
  if (t.has(key)) return t(key);
  const words = action.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Dataset({ dataset }: { dataset: CallDataset }): ReactElement {
  const t = useTranslations("activity");
  if (dataset.state === "readable") return <div>{dataset.name}</div>;
  return <div className={styles.quiet}>{t(`datasetStates.${dataset.state}`)}</div>;
}

function CallRow({ call }: { call: Call }): ReactElement {
  const tTime = useTranslations("time");
  const t = useTranslations("activity");
  const locale = useLocale();
  return (
    <tr>
      <td className={styles.nowrap}>{formatDateTime(call.createdAt, locale)}</td>
      <td>{call.userEmail ?? <span className={styles.quiet}>{t("deletedAccount")}</span>}</td>
      <td>{call.team ?? <span className={styles.quiet}>{t("personal")}</span>}</td>
      <td>{isSource(call.source) ? t(`sources.${call.source}`) : call.source}</td>
      <td>{actionLabel(call.action, t)}</td>
      <td>
        {call.datasets.length > 0
          ? call.datasets.map((dataset, index) => <Dataset key={index} dataset={dataset} />)
          : <span className={styles.quiet}>—</span>}
      </td>
      <td>{call.target ?? <span className={styles.quiet}>—</span>}</td>
      <td className={call.success ? undefined : styles.failed}>{call.success ? t("success") : t("failed")}</td>
      <td className={styles.nowrap}>{formatDuration(call.durationMs / 1000, tTime)}</td>
    </tr>
  );
}

/** Who called this server, from where and what they did. The server decides whose calls are here. */
export default function CallLog(): ReactElement {
  const t = useTranslations("activity");
  const { localInstance } = useCogniInstance();
  const { tenant } = useTenant();
  const teamId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;
  const [filters, setFilters] = useState<CallFilters>({ hours: 24 * 7, source: null, success: null, userId: null });
  const [page, setPage] = useState(0);

  const calls = useQuery({
    queryKey: ["activity-calls", teamId, filters, page],
    queryFn: () => getCalls(filters, page, localInstance),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const seesTeam = calls.data?.seesTeam === true;
  const members = useQuery({
    queryKey: ["activity-calls", teamId, "members"],
    queryFn: () => getTeamMembers(teamId ?? "", localInstance),
    enabled: teamId !== null && seesTeam,
    retry: false,
  });

  function filter(change: Partial<CallFilters>): void {
    setFilters((current) => ({ ...current, ...change }));
    setPage(0);
  }

  const total = calls.data?.total ?? 0;
  const first = page * CALLS_PER_PAGE;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 style={pageTitleStyle}>{t("title")}</h1>
        <p>
          {t("note")}{" "}
          {seesTeam ? t("seesTeam") : t("seesOwn")}
        </p>
      </header>

      <div className={styles.filters}>
        <label>
          {t("period")}
          <select
            style={selectStyle}
            value={String(filters.hours)}
            onChange={(event) => filter({ hours: event.target.value === "null" ? null : Number(event.target.value) })}
          >
            {PERIODS.map(({ label, hours }) => <option key={label} value={String(hours)}>{t(`periods.${label}`)}</option>)}
          </select>
        </label>
        <label>
          {t("source")}
          <select
            style={selectStyle}
            value={filters.source ?? ""}
            onChange={(event) => filter({ source: isSource(event.target.value) ? event.target.value : null })}
          >
            <option value="">{t("all")}</option>
            {SOURCES.map((source) => <option key={source} value={source}>{t(`sources.${source}`)}</option>)}
          </select>
        </label>
        <label>
          {t("result")}
          <select
            style={selectStyle}
            value={filters.success === null ? "" : String(filters.success)}
            onChange={(event) => filter({ success: event.target.value === "" ? null : event.target.value === "true" })}
          >
            <option value="">{t("all")}</option>
            <option value="true">{t("success")}</option>
            <option value="false">{t("failed")}</option>
          </select>
        </label>
        {seesTeam && (
          <label>
            {t("person")}
            <select
              style={selectStyle}
              value={filters.userId ?? ""}
              onChange={(event) => filter({ userId: event.target.value || null })}
            >
              <option value="">{t("everyone")}</option>
              {(members.data ?? []).map((member) => <option key={member.id} value={member.id}>{member.email}</option>)}
            </select>
          </label>
        )}
        <button type="button" style={ghostButtonStyle} disabled={calls.isFetching} onClick={() => void calls.refetch()}>
          {t("refresh")}
        </button>
      </div>

      <div style={cardStyle}>
        {calls.isError ? (
          <div className={styles.message} role="alert">{t("loadFailed")}</div>
        ) : calls.isPending ? (
          <div className={styles.message}>{t("loading")}</div>
        ) : calls.data.calls.length === 0 ? (
          <div className={styles.message}>{t("empty")}</div>
        ) : (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {COLUMNS.map((column) => (
                    <th key={column} scope="col">{t(`columns.${column}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{calls.data.calls.map((call) => <CallRow key={call.id} call={call} />)}</tbody>
            </table>
          </div>
        )}
      </div>

      {total > 0 && !calls.isError && (
        <div className={styles.pages}>
          <span>{t("range", { first: String(first + 1), last: String(Math.min(first + CALLS_PER_PAGE, total)), total: String(total) })}</span>
          <div>
            <button type="button" style={ghostButtonStyle} disabled={page === 0} onClick={() => setPage(page - 1)}>{t("newer")}</button>
            <button type="button" style={ghostButtonStyle} disabled={first + CALLS_PER_PAGE >= total} onClick={() => setPage(page + 1)}>{t("older")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
