import { Button, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { ConnectButton, SourceMark, SourceRow, useBrings } from "./parts";
import { SourcePage } from "./SourcePage";
import type { Returned, DataSource, SourceProblem, SourceProvider, Sources, SourcesServer } from "./types";

/** How accounts and services are put in order. `providers` are only those that can be connected. */
export interface SourceListProps { providers: SourceProvider[]; sources: DataSource[]; busy: string | null; onConnect: (providerId: string) => void }
export interface SourcesPageProps {
  server: SourcesServer;
  /** From the address, `/sources/<provider>/<sourceId>`. Null for the list. */
  sourceId: string | null;
  /** From the address, after somebody came back from a service without being connected. */
  returned: Returned | null;
  List?: ComponentType<SourceListProps>;
}

export function SourcesPage({ server, sourceId, returned, List = SourcesByService }: SourcesPageProps) {
  const t = useTranslations("sources"), { answer, retry, look, show } = useAnswer(() => server.list(), "sources");
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<SourceProblem | null>(null), [stillThere, setStillThere] = useState<string | null>(null);
  const syncing = answer?.ok === true && answer.value.sources.some(({ sync }) => sync.state === "syncing");
  useEffect(() => {
    if (!syncing) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [syncing, look]);
  async function connect(id: string) {
    setBusy(id); setProblem(null);
    const said = await server.connect(id);
    if (!said.ok) { setBusy(null); setProblem(said.problem); }
  }
  const shown = (value: Sources) => show({ ok: true, value });
  if (answer?.ok && sourceId) {
    const source = answer.value.sources.find(({ id }) => id === sourceId);
    return <SourcePage key={sourceId} server={server} source={source ?? null} mayAgain={answer.value.providers.some(({ id, ready }) => ready && id === source?.provider.id)} busy={busy !== null} problem={problem} onConnect={connect} onChanged={shown} stillThere={stillThere !== null} onEnded={(value, left) => { setStillThere(left ? sourceId : null); shown(value); }} />;
  }
  const all = answer?.ok ? answer.value : null, ready = all?.providers.filter((one) => one.ready) ?? [], missing = all?.providers.filter((one) => !one.ready) ?? [];
  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <header><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></header>
      {returned && <Notice tone={returned.outcome === "refused" ? "info" : "danger"}>{t(`returned.${returned.outcome}`, { name: all?.providers.find(({ id }) => id === returned.provider)?.name ?? returned.provider })}</Notice>}
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : (
        <>
          {ready.length === 0 && answer.value.sources.length === 0 ? <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("noneReady")}</h2><p className="mx-auto mt-1 max-w-md text-body text-muted">{t(answer.value.administers ? "noneReadyAdmin" : "noneReadyNote")}</p></div>
            : <List providers={ready} sources={answer.value.sources} busy={busy} onConnect={(id) => void connect(id)} />}
          {missing.length > 0 && answer.value.administers && (
            <section aria-label={t("missingTitle")} className="grid gap-2">
              <h2 className="text-control font-semibold">{t("missingTitle")}</h2>
              <p className="max-w-prose text-control text-muted">{t("missingNote")}</p>
              <ul className="grid gap-1.5 text-control">{missing.map(({ id, name, needs = [] }) => <li key={id} className="break-words"><span className="font-semibold">{name}</span>{needs.length > 0 && <> {needs.map((one) => <code key={one} className="mr-1.5 inline-block rounded-badge bg-sunken px-1.5 font-code">{one}</code>)}</>}</li>)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** A card for each service, with the accounts of it inside. */
export function SourcesByService({ providers, sources, busy, onConnect }: SourceListProps) {
  const brings = useBrings();
  // A service that cannot be connected any more may still have accounts.
  const all = [...providers, ...sources.map(({ provider }) => ({ ...provider, ready: false }))].filter((one, at, list) => list.findIndex(({ id }) => id === one.id) === at);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {all.map((one) => {
        const mine = sources.filter(({ provider }) => provider.id === one.id);
        return (
          <section key={one.id} aria-label={one.name} className="overflow-hidden rounded-card border border-line bg-surface">
            <div className="flex items-center gap-3 px-4 py-3"><SourceMark provider={one} /><div className="min-w-0 flex-1"><h2 className="text-heading">{one.name}</h2><p className="text-caption text-muted">{brings(one.id)}</p></div>{one.ready && <ConnectButton provider={one} again={mine.some(({ ended }) => !ended)} busy={busy} onConnect={onConnect} />}</div>
            {mine.length > 0 && <ul className="divide-y divide-line border-t border-line">{mine.map((source) => <li key={source.id}><SourceRow named source={source} /></li>)}</ul>}
          </section>
        );
      })}
    </div>
  );
}
