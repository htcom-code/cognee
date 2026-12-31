import { Badge } from "@cognee-ui/core";
import { useFormatter, useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import type { NewsAnswer, Release } from "./types";

/** A day, not a moment: the same one wherever it is read. */
function useDay() {
  const format = useFormatter();
  return (on: string) => format.dateTime(new Date(on), { dateStyle: "long", timeZone: "UTC" });
}

/** The newest lines, below the links of the help. Nothing at all where nothing is written down. */
export function NewsInMenu({ answer, onGo }: { answer: NewsAnswer | null; onGo: () => void }) {
  const t = useTranslations("news"), title = useTranslations("shell.help.links")("releases"), { Link, language } = useApp(), day = useDay();
  if (answer?.ok && answer.value.releases.length === 0) return null;
  const newest = answer?.ok ? answer.value.releases[0] : null;
  return (
    <section aria-label={title} className="mt-1 border-t border-line px-3 pt-3">
      <h2 className="text-control font-semibold">{title}</h2>
      {newest ? <>
        <p className="wrap-anywhere text-caption text-muted">{newest.version}, {day(newest.on)}</p>
        <ul className="mt-1.5 grid list-disc gap-1 wrap-anywhere pl-4 text-control">{[...newest.added, ...newest.fixed].slice(0, 3).map((line, index) => <li key={index}>{line[language]}</li>)}</ul>
      </> : <p role="status" className="mt-1 text-control text-muted">{t(answer ? "failed" : "loading")}</p>}
      <Link href="/news" onClick={onGo} className="flex min-h-11 items-center text-control font-semibold underline underline-offset-4 xl:min-h-10">{t("all")}</Link>
    </section>
  );
}

export function OneRelease({ release: { version, on, added, fixed }, runs }: { release: Release; runs: boolean }) {
  const t = useTranslations("news"), { language } = useApp(), day = useDay();
  return (
    <section aria-label={version} className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="min-w-0 wrap-anywhere text-heading">{version}</h2>{runs && <Badge tone="selected">{t("here")}</Badge>}<span className="text-control text-muted sm:ml-auto">{day(on)}</span></div>
      {([["added", added], ["fixed", fixed]] as const).map(([kind, lines]) => lines.length > 0 && (
        <div key={kind} className="min-w-0"><h3 className="text-control font-semibold">{t(kind)}</h3><ul className="mt-1 grid list-disc gap-1 wrap-anywhere pl-5 text-body">{lines.map((line, index) => <li key={index}>{line[language]}</li>)}</ul></div>
      ))}
    </section>
  );
}
