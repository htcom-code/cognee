/** What was done on this server, what it says about itself, and how long both are kept. */

export type AuditKind = "account" | "team" | "share" | "key" | "connection" | "signIn" | "setting";

/**
 * What is different in a setting, by the name the server gives it, such as "sign_up.on" or "port".
 * Null is a value that is not set, and "" one that was saved empty. A list is one text with commas. Never a secret.
 */
export interface SettingChange { name: string; before: string | null; after: string | null }

/** One line of the audit record. It is only ever added, and never holds a secret. */
export interface AuditRow {
  id: string;
  at: string;
  kind: AuditKind;
  /** The name the server gives it. One without a text is shown as it is. */
  action: string;
  /** Null is the server itself. */
  actor: string | null;
  via: "web" | "mcp" | "api" | "server";
  /** The account, team, dataset, tool or setting it was done to. */
  subject: string | null;
  /** Null when the subject is the team itself. */
  team: string | null;
  /** By name, such as "level", "reason", "before" and "after". Of a secret only that it was changed. */
  details: Record<string, string>;
  /** Of a setting, in place of "before" and "after" in the details. */
  changes?: SettingChange[];
}

export type RecordsProblem = "notAllowed" | "changed" | "offline" | "unknown";
export type RecordsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: RecordsProblem };
/** The newest first. The next page begins after the last id. */
export interface Page<Row> { rows: Row[]; hasMore: boolean }

/** For administrators of the server, and with the rows of one team for its owner and admins. */
export interface AuditServer {
  /** `account` is a part of an address or name, of who did it or whom it was about. */
  rows(which: { kind: AuditKind | null; account: string; after: string | null }): Promise<RecordsAnswer<Page<AuditRow>>>;
}

export type LogLevel = "error" | "warning" | "info" | "debug";
export interface LogLine {
  id: string;
  at: string;
  level: LogLevel;
  /** The part of the server that wrote it. */
  source: string;
  text: string;
  /** Contents of documents or questions were in it, and were taken out. */
  cut: boolean;
}
export type CallSource = "web" | "mcp" | "api";
/** "unknown" is a call that failed without a reason written down, as those from before reasons were kept. The log has nothing under its id. */
export type CallProblem = "notAllowed" | "notFound" | "badRequest" | "tooMuch" | "modelFailed" | "tookTooLong" | "serverFailed" | "unknown";
export interface CallRow {
  id: string;
  at: string;
  /** Null for an account that was deleted. */
  person: string | null;
  team: string | null;
  source: CallSource;
  action: string;
  /** Those the person who looks may see, by name. */
  datasets: string[];
  target: string | null;
  durationMs: number;
  /** Null when it worked. */
  problem: CallProblem | null;
}
export interface Calls extends Page<CallRow> {
  /** Null for somebody who sees their own calls alone. */
  people: { id: string; email: string }[] | null;
}
export interface ActivityServer {
  calls(which: { days: number | null; source: CallSource | null; failed: boolean; personId: string | null; after: string | null }): Promise<RecordsAnswer<Calls>>;
}

/** Days, or null for no limit. Zero writes nothing down any more. */
export type Keep = number | null;
export interface Keeping { log: Keep; calls: Keep; changed: { byEmail: string; at: string } | null }

/** For administrators of the server. */
export interface LogServer {
  /**
   * Of one day, as "2026-12-01". `level` also brings what is worse.
   * `text` may be the id of a call, see `isCallId`. Then `day` is not used, and the lines of all days are looked through.
   */
  lines(which: { day: string; level: LogLevel; text: string; after: string | null }): Promise<RecordsAnswer<Page<LogLine>>>;
  keeping(): Promise<RecordsAnswer<Keeping>>;
  /** What a change would delete at once. */
  wouldDelete(keep: Pick<Keeping, "log" | "calls">): Promise<RecordsAnswer<{ calls: number; logDays: number }>>;
  keep(keep: Pick<Keeping, "log" | "calls">): Promise<RecordsAnswer<Keeping>>;
}

/** Calls are numbered with a UUID. */
export const isCallId = (text: string) => /^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(text.trim());
