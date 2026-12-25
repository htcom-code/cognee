import type { Translator } from "@/i18n/types";

// Server returns some timestamps as naive ISO (no timezone designator), but
// they are actually UTC. Appending "Z" forces JS to parse them as UTC instead
// of local — without this, CEST users see everything offset by 2 hours.
export function parseServerIso(iso: string): Date {
  const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(iso);
  return new Date(hasTz ? iso : iso + "Z");
}

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return parseServerIso(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Full, unambiguous timestamp (year + seconds) — for tables/logs where a
 *  short "Aug 6, 2:34 PM" (see `formatDate`) is too lossy to tell days/years apart. */
export function formatDateTime(iso: string | null, locale = "en-US"): string {
  if (!iso) return "—";
  const d = parseServerIso(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = parseServerIso(iso);
  const t = d.getTime();
  if (Number.isNaN(t)) return "—";
  const diffMs = Date.now() - t;
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const CLOCK_TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
const CLOCK_DATE_TIME: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", ...CLOCK_TIME };

/**
 * "1:27 PM" for a timestamp from today, "Sep 30, 1:27 PM" otherwise — the one
 * formatter for any clock time this feature shows next to a relative "ago"
 * or duration figure (a session's start, a connection's first-seen date).
 * Two ad-hoc formatters here used to disagree on both the day cutoff and the
 * hour style (13:27 vs 1:27 PM) for what was the same instant. Null when
 * `iso` is missing or fails to parse, same as `formatDate`.
 */
export function formatClockTime(iso: string | null, now: Date, locale = "en-US"): string | null {
  if (!iso) return null;
  const d = parseServerIso(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return d.toLocaleString(locale, sameDay ? CLOCK_TIME : CLOCK_DATE_TIME);
}

export function durationSeconds(s: { started_at: string | null; ended_at: string | null; last_activity_at: string | null }): number {
  if (!s.started_at) return 0;
  const start = new Date(s.started_at).getTime();
  const endIso = s.ended_at || s.last_activity_at;
  if (!endIso) return 0;
  return Math.max(0, (new Date(endIso).getTime() - start) / 1000);
}

export function formatDuration(sec: number, t: Translator<"time">): string {
  if (sec < 1) return t("seconds", { n: sec.toFixed(1) });
  if (sec < 60) return t("seconds", { n: Math.round(sec) });
  if (sec < 3600) return t("minutesSeconds", { m: Math.floor(sec / 60), s: Math.round(sec % 60) });
  return t("hoursMinutes", { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60) });
}
