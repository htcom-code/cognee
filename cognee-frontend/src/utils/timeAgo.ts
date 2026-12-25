import type { Translator } from "@/i18n/types";

/**
 * Coarse "how long ago" for timestamps shown next to live state.
 *
 * Lived in AgentActivityTerminal, a 991-line client component. Importing eight
 * lines of arithmetic from there pulled the whole terminal into any page that
 * wanted a relative time, so it moved out; that module re-exports it and its
 * callers are unchanged.
 */
export function timeAgo(dateStr: string, t: Translator<"time">): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t("justNow");
  if (mins < 60) return t("minutesAgo", { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t("hoursAgo", { n: hours });
  return t("daysAgo", { n: Math.floor(hours / 24) });
}
