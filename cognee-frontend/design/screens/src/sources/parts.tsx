import { Badge, Button, cn, ProviderLogo } from "@cognee-ui/core";
import type { ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import type { DataSource } from "./types";

/** They have one app together, and one logo. */
export const isGoogle = (id: string) => id === "gmail" || id.startsWith("google_");

/** The logos there are, and a letter for the others. */
export function SourceMark({ provider }: { provider: { id: string; name: string } }) {
  const logo = provider.id === "github" ? "github" : isGoogle(provider.id) ? "google" : null;
  return <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-control bg-sunken text-body font-semibold">{logo ? <ProviderLogo provider={logo} /> : provider.name.slice(0, 1)}</span>;
}

export const placeOf = ({ id, provider }: { id: string; provider: { id: string } }) => `/sources/${provider.id}/${encodeURIComponent(id)}`;

export function Section({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return <section aria-label={title} className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:p-5"><div><h2 className="text-heading">{title}</h2>{note && <p className="mt-0.5 max-w-prose text-control text-muted">{note}</p>}</div>{children}</section>;
}

/** The one thing to know about it now. */
export function SourceState({ source }: { source: DataSource }) {
  const t = useTranslations("sources"), { sync, ended, schedule, chosen } = source;
  if (ended) return <Badge tone="danger">{t("states.ended")}</Badge>;
  if (schedule.paused) return <Badge>{t("states.paused")}</Badge>;
  if (sync.state === "syncing") return <Badge tone="selected">{t("states.syncing")}</Badge>;
  if (chosen === 0) return <Badge tone="warning">{t("states.nothing")}</Badge>;
  return sync.state === "partly" ? <Badge tone={sync.reason === "catchingUp" ? "selected" : "warning"}>{t(sync.reason === "catchingUp" ? "states.catchingUp" : sync.reason === "readsOnly" ? "states.readsOnly" : "states.partly")}</Badge> : null;
}

/** When it last came, how many there are, and how often it comes. While the first time still runs, or was stopped in between, there are some already although no time is known. */
export function useFacts() {
  const t = useTranslations("sources"), ago = useAgo(), every = useEvery();
  return ({ sync, items, schedule, ended }: DataSource) => ended ? [t("endedAgo", { ago: ago(ended.at) })] : [sync.lastAt ? t("last", { ago: ago(sync.lastAt) }) : !items && t("never"), items !== null && (items > 0 || sync.lastAt !== null) && t("items", { count: items }), every(schedule.everyMinutes)].filter((one): one is string => Boolean(one));
}

export function useEvery() {
  const t = useTranslations("sources");
  return (minutes: number | null) => minutes === null ? t("byHand") : minutes < 60 ? t("everyMinutes", { count: minutes }) : minutes < 1440 ? t("everyHours", { count: minutes / 60 }) : t("everyDays", { count: minutes / 1440 });
}

export function useDay() {
  const format = useFormatter();
  return (day: string) => format.dateTime(new Date(day), { dateStyle: "medium" });
}

export function SourceRow({ source, named }: { source: DataSource; /** The service stands there already. */ named?: boolean }) {
  const { Link } = useApp(), t = useTranslations("sources"), facts = useFacts();
  return (
    <Link href={placeOf(source)} className="flex min-h-11 min-w-0 items-center gap-3 rounded-control px-4 py-3">
      {!named && <SourceMark provider={source.provider} />}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold">{!named && source.provider.name}<span className={cn("min-w-0 break-words", !named && "text-control font-normal text-muted")}>{source.account ?? t("noAccount")}</span><SourceState source={source} /></span>
        <span className="mt-0.5 block text-caption text-muted">{facts(source).join(" · ")}</span>
      </span>
    </Link>
  );
}

export function ConnectButton({ provider, again, busy, onConnect }: { provider: { id: string; name: string }; again: boolean; busy: string | null; onConnect: (id: string) => void }) {
  const t = useTranslations("sources");
  return <Button className="shrink-0" aria-label={t(again ? "connectMore" : "connectNamed", { name: provider.name })} busy={busy === provider.id} disabled={busy !== null && busy !== provider.id} onClick={() => onConnect(provider.id)}>{t(again ? "more" : "connect")}</Button>;
}

const TOLD = ["google_drive", "gmail", "google_calendar", "dropbox", "github", "linear", "notion", "slack"] as const;
/** What comes from it. A service that was added to the server later has no text here. */
export function useBrings() {
  const t = useTranslations("sources.brings");
  return (id: string) => { const known = TOLD.find((one) => one === id); return known ? t(known) : null; };
}
