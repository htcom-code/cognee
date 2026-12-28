import { isCallId, type ActivityServer, type AuditRow, type AuditServer, type CallRow, type Keeping, type LogLine, type LogServer, type Page, type RecordsAnswer, type SettingChange } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

interface PageBody<Row> { rows: Row[]; hasMore: boolean }
type AuditBody = Omit<AuditRow, "id" | "changes"> & { id: number; changes: SettingChange[] | null };
interface CallsBody {
  hasMore: boolean;
  people: { id: string; email: string }[] | null;
  calls: {
    id: string; createdAt: string; userEmail: string | null; team: string | null; source: CallRow["source"]; action: string;
    datasets: { name: string | null }[]; target: string | null; problem: CallRow["problem"]; durationMs: number;
  }[];
}
interface KeepingBody { log: Keeping["log"]; calls: Keeping["calls"]; changed_by: string | null; changed_at: string | null }

const PATH = "/v1/records";
const DAY = 24 * 60 * 60 * 1000;

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): RecordsAnswer<Value> {
  return answer.ok ? { ok: true, value: toValue(answer.body) } : { ok: false, problem: problemOf(answer.status, { 403: "notAllowed" }) };
}
const query = (values: Record<string, string | number | null>) =>
  new URLSearchParams(Object.entries(values).flatMap(([name, value]) => (value === null || value === "" ? [] : [[name, String(value)]]))).toString();

/** The record of the whole server, or the rows of one team. */
export const auditServer = (teamId: string | null): AuditServer => ({
  rows: async ({ kind, account, after }) =>
    read(await ask<PageBody<AuditBody>>("GET", `${PATH}/audit?${query({ team_id: teamId, kind, account, after })}`), ({ rows, hasMore }): Page<AuditRow> => ({
      // A row about the team itself names it once.
      rows: rows.map(({ id, changes, team, ...row }) => ({ ...row, id: String(id), team: team === row.subject ? null : team, changes: changes ?? undefined })), hasMore,
    })),
});

export const activityServer: ActivityServer = {
  calls: async ({ days, source, failed, personId, after }) => {
    const since = days === null ? null : new Date(Date.now() - days * DAY).toISOString();
    const which = query({ since, source, success: failed ? "false" : null, user_id: personId, after });
    return read(await ask<CallsBody>("GET", `/v1/activity/calls?${which}`), ({ people, calls, hasMore }) => ({
      people, hasMore,
      rows: calls.map(({ createdAt, userEmail, datasets, ...call }): CallRow => ({
        id: call.id, team: call.team, source: call.source, action: call.action, target: call.target, problem: call.problem, durationMs: call.durationMs,
        at: createdAt, person: userEmail, datasets: datasets.flatMap(({ name }) => name ?? []),
      })),
    }));
  },
};

/** A call is looked for on every day: whoever comes from the call does not choose its day. */
function timesOf(day: string, text: string) {
  if (isCallId(text)) return { since: new Date(0).toISOString(), until: new Date(Date.now() + DAY).toISOString() };
  const since = new Date(`${day}T00:00`), until = new Date(since);
  until.setDate(until.getDate() + 1);
  return { since: since.toISOString(), until: until.toISOString() };
}
const toKeeping = ({ log, calls, changed_by, changed_at }: KeepingBody): Keeping => ({
  log, calls, changed: changed_by && changed_at ? { byEmail: changed_by, at: changed_at } : null,
});

export const logServer: LogServer = {
  lines: async ({ day, level, text, after }) =>
    read(await ask<PageBody<LogLine>>("GET", `${PATH}/log?${query({ ...timesOf(day, text), level, text, after })}`), (page) => page),
  keeping: async () => read(await ask<KeepingBody>("GET", `${PATH}/keeping`), toKeeping),
  wouldDelete: async (keep) => read(await ask<{ calls: number; log_days: number }>("POST", `${PATH}/keeping/check`, keep), ({ calls, log_days }) => ({ calls, logDays: log_days })),
  keep: async (keep) => read(await ask<KeepingBody>("PUT", `${PATH}/keeping`, keep), toKeeping),
};
