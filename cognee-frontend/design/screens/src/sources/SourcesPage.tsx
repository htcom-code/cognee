import { Button, Dialog, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { useFresh } from "../shell/time";
import { AppEditor, makerOf, Problem, WithApp } from "./AppParts";
import { FirstPage } from "./FirstPage";
import { ServiceCard } from "./ServiceCard";
import { SourcePage } from "./SourcePage";
import type { DataSource, Returned, SourceAnswer, SourceApp, SourceProblem, Sources, SourceService, SourcesServer } from "./types";

/** How accounts and services are put in order. `renderCard` gives the card of a service with these accounts in it. */
export interface SourceListProps { services: SourceService[]; sources: DataSource[]; renderCard: (service: SourceService, sources: DataSource[]) => ReactNode }
export interface SourcesPageProps {
  server: SourcesServer;
  /** From the address, `/sources/<service>`: where an administrator connects a service the server does not use yet. Null elsewhere. */
  serviceId: string | null;
  /** From the address, `/sources/<service>/<sourceId>`. Null for the list. */
  sourceId: string | null;
  /** From the address, after somebody came back from a service without being connected. */
  returned: Returned | null;
  List?: ComponentType<SourceListProps>;
}

export function SourcesPage({ server, serviceId, sourceId, returned, List = SourcesByService }: SourcesPageProps) {
  const t = useTranslations("sources"), { go } = useApp(), { answer, retry, look, show } = useAnswer(() => server.list(), "sources");
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<SourceProblem | null>(null), [stillThere, setStillThere] = useState<string | null>(null);
  const [told, setTold] = useState<{ tone: "success" | "info"; text: string } | null>(null), [leaving, setLeaving] = useState<string | null>(null), [managing, setManaging] = useState<string | null>(null);
  const now = answer?.ok ? answer.value : null, find = (id: string | null | undefined) => now?.services.find((one) => one.id === id) ?? null;
  const syncing = now?.sources.some(({ sync }) => sync.state === "syncing") ?? false;
  useFresh(look);
  useEffect(() => {
    if (!syncing) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [syncing, look]);
  const shown = (value: Sources) => show({ ok: true, value });
  async function run(service: SourceService, ask: () => Promise<SourceAnswer<Sources | null>>): Promise<boolean> {
    setBusy(service.id); setProblem(null); setTold(null);
    const said = await ask();
    setBusy(null);
    if (said.ok) { if (said.value) shown(said.value); return true; }
    setProblem(said.problem);
    // Somebody has stopped it since the page was opened.
    if (said.problem === "notReady") look();
    return false;
  }
  function connect(id: string) {
    const service = find(id);
    if (!service) return;
    if (service.on) return void run(service, () => server.connect(id));
    setTold(null); setProblem(null);
    go(`/sources/${id}`);
  }
  if (now && sourceId) {
    const source = now.sources.find(({ id }) => id === sourceId), service = find(source?.provider.id);
    return <SourcePage key={sourceId} server={server} source={source ?? null} mayAgain={service !== null && (service.on || now.administers)} busy={busy !== null} problem={problem} onConnect={connect} onChanged={shown} stillThere={stillThere !== null} onEnded={(value, left) => { setStillThere(left ? sourceId : null); shown(value); }} />;
  }
  const opened = find(serviceId), managed = find(managing), back = returned && find(returned.provider);
  if (opened && now?.administers && (!opened.on || leaving === opened.id)) return <FirstPage key={opened.id} server={server} service={opened} onLeaving={(value) => { setLeaving(opened.id); shown(value); }} onSaved={(value, names) => { shown(value); setTold({ tone: "success", text: t("app.savedOnly", { name: names }) }); go("/sources"); }} />;
  const accounts = (id: string, { sharedWith }: SourceApp) => [id, ...sharedWith.map((one) => one.id)].reduce((sum, one) => sum + (find(one)?.accounts ?? 0), 0);
  const done = (value: Sources, tone: "success" | "info", text: string) => { shown(value); setManaging(null); setTold({ tone, text }); };
  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <header><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></header>
      {returned && <Notice tone={returned.outcome === "refused" ? "info" : "danger"}>{returned.outcome === "refused" && back?.on && back.accounts === 0 ? t("app.cancelled", { name: back.name }) : t(`returned.${returned.outcome}`, { name: back?.name ?? returned.provider })}</Notice>}
      {told && <Notice tone={told.tone}>{told.text}</Notice>}
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Problem problem={answer.problem} name="" action={<Button onClick={retry}>{t("retry")}</Button>} />
        : <List services={answer.value.services} sources={answer.value.sources} renderCard={(service, sources) => (
          <ServiceCard key={service.id} service={service} sources={sources} administers={answer.value.administers} busy={busy} onConnect={() => connect(service.id)} onManage={() => { setTold(null); setManaging(service.id); }}
            onAsk={(message) => run(service, () => server.ask(service.id, message))} onForget={(id) => run(service, () => server.forget(service.id, id))} onReject={(id, reason) => run(service, () => server.reject(service.id, id, reason))} />
        )} />}
      {managed && (
        <Dialog title={t("app.title", { name: makerOf(managed) })} closeLabel={t("close")} onClose={() => setManaging(null)}>
          <WithApp server={server} service={managed}>{(app) => <AppEditor server={server} service={managed} app={app} accounts={(one) => accounts(managed.id, one)} onSaved={(value) => done(value, "success", t("app.saved"))} onStopped={(value, names) => done(value, "info", t("app.stopped", { name: names }))} />}</WithApp>
        </Dialog>
      )}
    </div>
  );
}

/** A card for each service, with the accounts of it inside. */
export function SourcesByService({ services, sources, renderCard }: SourceListProps) {
  return <div className="grid items-start gap-4 lg:grid-cols-2">{services.map((one) => renderCard(one, sources.filter(({ provider }) => provider.id === one.id)))}</div>;
}
