import { useFormatter, useTranslations } from "use-intl";
import { Section } from "./parts";
import type { DataSource, SyncCounts, SyncProgress } from "./types";

/** What GitHub counts are whole repositories, and not what is in them. */
const ofRepositories = ({ provider }: DataSource) => provider.id === "github";
const KINDS = ["changed", "same", "gone", "skipped", "failed"] as const;

/** What the last time brought. While it runs again, how far that is. */
export function LastTime({ source }: { source: DataSource }) {
  const { sync: { state, counts, progress }, provider } = source, repositories = ofRepositories(source);
  if (state === "syncing" && progress) return <Running progress={progress} repositories={repositories} />;
  return counts && <Counted counts={counts} name={provider.name} repositories={repositories} />;
}

function Running({ progress: { phase, completed, total }, repositories }: { progress: SyncProgress; repositories: boolean }) {
  const t = useTranslations("sources.counts"), step = t(`phases.${phase}`), known = completed !== null && total !== null && total > 0;
  return (
    <Section title={t("now")} note={known ? t("nowNote") : undefined}>
      <div className="grid gap-2">
        <div className="flex flex-wrap justify-between gap-x-3 text-control"><p role="status" className="font-semibold">{step}</p>{completed !== null && <p className="text-muted">{known ? t(repositories ? "ofRepositories" : "of", { completed, total }) : t("soFar", { count: completed })}</p>}</div>
        {known && <div role="progressbar" aria-label={step} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(completed, total)} className="h-2 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (completed / total) * 100)}%` }} /></div>}
      </div>
    </Section>
  );
}

function Counted({ counts, name, repositories }: { counts: SyncCounts; name: string; repositories: boolean }) {
  const t = useTranslations("sources.counts"), format = useFormatter(), unknown = KINDS.filter((kind) => counts[kind] === null);
  return (
    <Section title={t("title")} note={counts.changed === 0 ? t("nothingNew") : undefined}>
      <dl className="grid divide-y divide-line">
        {KINDS.map((kind) => { const count = counts[kind]; return count !== null && (
          <div key={kind} className="flex items-baseline gap-4 py-2.5 first:pt-0 last:pb-0">
            <dt className="min-w-0 flex-1 text-control font-medium">{t(`kinds.${kind}`)}<span className="block text-caption font-normal text-muted">{t(`means.${kind}`)}</span></dt>
            <dd className="text-heading tabular-nums">{t(repositories ? "repositories" : "number", { count })}</dd>
          </div>
        ); })}
      </dl>
      {unknown.length > 0 && <p className="text-caption text-muted">{t("notCounted", { name, kinds: format.list(unknown.map((kind) => t(`kinds.${kind}`))) })}</p>}
    </Section>
  );
}
