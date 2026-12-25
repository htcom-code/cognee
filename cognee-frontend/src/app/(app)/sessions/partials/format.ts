import type { Translator } from "@/i18n/types";
import type { Locale } from "@/i18n/locale";

// Server returns some timestamps as naive ISO (no timezone designator), but
// they are actually UTC. Appending "Z" forces JS to parse them as UTC instead
// of local — without this, CEST users see everything offset by 2 hours.
export function parseServerIso(iso: string): Date {
  const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(iso);
  return new Date(hasTz ? iso : iso + "Z");
}

export function formatDate(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  return parseServerIso(iso).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function formatRelativeTime(iso: string | null | undefined, locale: Locale, t: Translator<"time">): string {
  if (!iso) return "—";
  const d = parseServerIso(iso);
  const time = d.getTime();
  if (Number.isNaN(time)) return "—";
  const diffMs = Date.now() - time;
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 60) return t("secondsAgo", { n: diffSec });
  if (diffSec < 3600) return t("minutesAgo", { n: Math.floor(diffSec / 60) });
  if (diffSec < 86400) return t("hoursAgo", { n: Math.floor(diffSec / 3600) });
  return d.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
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
