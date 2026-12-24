"use client";

import { useState, type ReactElement } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CALLS_PER_PAGE, getCalls, type Call, type CallDataset, type CallFilters, type CallSource } from "@/modules/activity/getCalls";
import { getTeamMembers } from "@/modules/permissions/teams";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { cardStyle, ghostButtonStyle, pageTitleStyle, selectStyle } from "@/ui/elements/panelTokens";
import { formatDateTime, formatDuration } from "@/utils/formatDate";
import styles from "./CallLog.module.css";

const PERIODS = [
  { label: "Last 24 hours", hours: 24 },
  { label: "Last 7 days", hours: 24 * 7 },
  { label: "Last 30 days", hours: 24 * 30 },
  { label: "All", hours: null },
] as const;

const SOURCES: Record<CallSource, string> = { web: "Web", mcp: "MCP", api: "API" };

const DATASET_STATES = { private: "Private dataset", deleted: "Deleted dataset" } as const;

function isSource(value: string): value is CallSource {
  return value in SOURCES;
}

/** "share_dataset" → "Share dataset": actions are the server's names, MCP tools included. */
function actionLabel(action: string): string {
  const words = action.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Dataset({ dataset }: { dataset: CallDataset }): ReactElement {
  if (dataset.state === "readable") return <div>{dataset.name}</div>;
  return <div className={styles.quiet}>{DATASET_STATES[dataset.state]}</div>;
}

function CallRow({ call }: { call: Call }): ReactElement {
  return (
    <tr>
      <td className={styles.nowrap}>{formatDateTime(call.createdAt)}</td>
      <td>{call.userEmail ?? <span className={styles.quiet}>Deleted account</span>}</td>
      <td>{call.team ?? <span className={styles.quiet}>Personal</span>}</td>
      <td>{isSource(call.source) ? SOURCES[call.source] : call.source}</td>
      <td>{actionLabel(call.action)}</td>
      <td>
        {call.datasets.length > 0
          ? call.datasets.map((dataset, index) => <Dataset key={index} dataset={dataset} />)
          : <span className={styles.quiet}>—</span>}
      </td>
      <td>{call.target ?? <span className={styles.quiet}>—</span>}</td>
      <td className={call.success ? undefined : styles.failed}>{call.success ? "Success" : "Failed"}</td>
      <td className={styles.nowrap}>{formatDuration(call.durationMs / 1000)}</td>
    </tr>
  );
}

/** Who called this server, from where and what they did. The server decides whose calls are here. */
export default function CallLog(): ReactElement {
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
        <h1 style={pageTitleStyle}>Activity</h1>
        <p>
          Searches, changes and shares made on the web, through MCP and through the API. Questions, answers and
          document text are not recorded.{" "}
          {seesTeam
            ? "You see your own calls and those made in this team."
            : "You see your own calls."}
        </p>
      </header>

      <div className={styles.filters}>
        <label>
          Period
          <select
            style={selectStyle}
            value={String(filters.hours)}
            onChange={(event) => filter({ hours: event.target.value === "null" ? null : Number(event.target.value) })}
          >
            {PERIODS.map(({ label, hours }) => <option key={label} value={String(hours)}>{label}</option>)}
          </select>
        </label>
        <label>
          Source
          <select
            style={selectStyle}
            value={filters.source ?? ""}
            onChange={(event) => filter({ source: isSource(event.target.value) ? event.target.value : null })}
          >
            <option value="">All</option>
            {Object.entries(SOURCES).map(([source, label]) => <option key={source} value={source}>{label}</option>)}
          </select>
        </label>
        <label>
          Result
          <select
            style={selectStyle}
            value={filters.success === null ? "" : String(filters.success)}
            onChange={(event) => filter({ success: event.target.value === "" ? null : event.target.value === "true" })}
          >
            <option value="">All</option>
            <option value="true">Success</option>
            <option value="false">Failed</option>
          </select>
        </label>
        {seesTeam && (
          <label>
            Person
            <select
              style={selectStyle}
              value={filters.userId ?? ""}
              onChange={(event) => filter({ userId: event.target.value || null })}
            >
              <option value="">Everyone</option>
              {(members.data ?? []).map((member) => <option key={member.id} value={member.id}>{member.email}</option>)}
            </select>
          </label>
        )}
        <button type="button" style={ghostButtonStyle} disabled={calls.isFetching} onClick={() => void calls.refetch()}>
          Refresh
        </button>
      </div>

      <div style={cardStyle}>
        {calls.isError ? (
          <div className={styles.message} role="alert">The activity log could not be loaded. Try Refresh.</div>
        ) : calls.isPending ? (
          <div className={styles.message}>Loading…</div>
        ) : calls.data.calls.length === 0 ? (
          <div className={styles.message}>No calls match these filters.</div>
        ) : (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {["Time", "Person", "Team", "Source", "Action", "Dataset", "Target", "Result", "Duration"].map((column) => (
                    <th key={column} scope="col">{column}</th>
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
          <span>{`${first + 1}–${Math.min(first + CALLS_PER_PAGE, total)} of ${total}`}</span>
          <div>
            <button type="button" style={ghostButtonStyle} disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
            <button type="button" style={ghostButtonStyle} disabled={first + CALLS_PER_PAGE >= total} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        </div>
      )}
    </div>
  );
}
