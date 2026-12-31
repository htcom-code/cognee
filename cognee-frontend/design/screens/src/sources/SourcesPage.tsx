import { Button, Dialog, Loading, Notice } from "@cognee-ui/core";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { McpSourceCard } from "../mcp/McpSourceCard";
import { McpFailed, McpMark } from "../mcp/parts";
import { ReadsOnly } from "../requests/ReadsOnly";
import type { McpAnswer, McpCard, McpProblem, McpServer } from "../mcp/types";
import { useAnswer, useApp } from "../shell/context";
import { useFresh } from "../shell/time";
import { AppEditor, makerOf, Problem, WithApp } from "./AppParts";
import { FirstPage } from "./FirstPage";
import { ServiceCard } from "./ServiceCard";
import { SlackGuide } from "./SlackGuide";
import { SourcePage } from "./SourcePage";
import type { DataSource, Returned, SourceAnswer, SourceApp, SourceProblem, Sources, SourceService, SourcesServer } from "./types";
import { Wishes } from "./Wishes";

/** How accounts and services are put in order. `renderCard` gives the card of a service with these accounts in it. */
export interface SourceListProps { services: SourceService[]; sources: DataSource[]; renderCard: (service: SourceService, sources: DataSource[]) => ReactNode; /** Those an administrator has registered. */ cards: McpCard[]; renderMcp: (card: McpCard, whoseToo?: boolean) => ReactNode }
export interface SourcesPageProps {
  server: SourcesServer;
  /** Left out where the server knows no MCP sources. */
  mcp?: McpServer;
  /** From the address, `/sources/<service>`: where an administrator connects a service the server does not use yet. Null elsewhere. */
  serviceId: string | null;
  /** From the address, `/sources/<service>/<sourceId>`. Null for the list. `/sources/slack/guide` is how to ask in Slack. */
  sourceId: string | null;
  /** From the address, after somebody came back from a service without being connected. */
  returned: Returned | null;
  List?: ComponentType<SourceListProps>;
}

export function SourcesPage({ server, mcp, serviceId, sourceId, returned, List = SourcesByAccount }: SourcesPageProps) {
  const t = useTranslations("sources"), { go, Link } = useApp(), { answer, retry, look, show } = useAnswer(() => server.list(), "sources");
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<SourceProblem | null>(null), [stillThere, setStillThere] = useState<string | null>(null);
  const [told, setTold] = useState<{ tone: "success" | "info"; text: string } | null>(null), [leaving, setLeaving] = useState<string | null>(null), [managing, setManaging] = useState<string | null>(null);
  const cards = useAnswer<McpAnswer<{ cards: McpCard[]; administers: boolean; mayWrite: boolean }>>(async () => mcp ? mcp.cards() : { ok: true, value: { cards: [], administers: false, mayWrite: true } }, "cards"), registered = cards.answer?.ok ? cards.answer.value.cards : [], [mcpProblem, setMcpProblem] = useState<{ id: string; problem: McpProblem } | null>(null);
  const now = answer?.ok ? answer.value : null, find = (id: string | null | undefined) => now?.services.find((one) => one.id === id) ?? null;
  // Either of the two can have heard later that somebody took it away.
  const mayWrite = now?.mayWrite !== false && !(cards.answer?.ok && !cards.answer.value.mayWrite);
  const syncing = now?.sources.some(({ sync }) => sync.state === "syncing") ?? false;
  const lookAll = useCallback(() => { look(); cards.look(); }, [look, cards.look]);
  useFresh(lookAll);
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
    // Somebody has stopped or hidden it since the page was opened, or the person may only read now.
    if (said.problem === "notReady" || said.problem === "hidden" || said.problem === "notAllowed") look();
    return false;
  }
  async function runMcp(id: string, ask: () => Promise<McpAnswer<null>>): Promise<boolean> {
    setBusy(id); setMcpProblem(null); setTold(null);
    const said = await ask();
    setBusy(null);
    if (!said.ok) setMcpProblem({ id, problem: said.problem });
    if (said.ok || said.problem === "notAllowed") lookAll();
    return said.ok;
  }
  function connect(id: string) {
    const service = find(id);
    // Its card asks what there is to know first.
    if (registered.some((one) => one.id === id)) return go("/sources");
    if (!service) return;
    if (service.on) return void run(service, () => server.connect(id));
    setTold(null); setProblem(null);
    go(`/sources/${id}`);
  }
  /** Of a hidden service only an account that is there can be signed in to again. */
  const mayAgain = (service: SourceService, { ended }: DataSource) => service.hidden ? service.on && (ended === null || ended.by === "service") : service.on || now?.administers === true;
  const backName = returned && (find(returned.provider)?.name ?? registered.find(({ id }) => id === returned.provider)?.name ?? returned.provider);
  if (now && serviceId === "slack" && sourceId === "guide") return <SlackGuide server={server} all={now} mayWrite={mayWrite} onChanged={shown} outcome={returned?.outcome ?? null} />;
  if (now && sourceId) {
    const source = now.sources.find(({ id }) => id === sourceId), service = find(source?.provider.id), card = registered.find(({ id }) => id === source?.provider.id);
    return <SourcePage key={sourceId} server={server} source={source ?? null} mark={card && <McpMark of={card} />} hidden={service?.hidden ?? false} mayWrite={mayWrite} usual={now.usual} followers={now.sources.filter(({ id, ended, schedule }) => id !== sourceId && !ended && schedule.asUsual).length} own={card ? card.whose === "each" : service !== null} onRefused={lookAll} mayAgain={!mayWrite ? false : card ? card.whose === "each" || now.administers : source !== undefined && service !== null && mayAgain(service, source)} busy={busy !== null} problem={problem} onConnect={connect} onChanged={shown} stillThere={stillThere !== null} onEnded={(value, left) => { setStillThere(left ? sourceId : null); shown(value); cards.look(); }} />;
  }
  const opened = find(serviceId), managed = find(managing), back = returned && find(returned.provider);
  if (opened && !opened.hidden && now?.administers && (!opened.on || leaving === opened.id)) return <FirstPage key={opened.id} server={server} service={opened} maySignIn={mayWrite} onLeaving={(value) => { setLeaving(opened.id); shown(value); }} onSaved={(value, names) => { shown(value); setTold({ tone: "success", text: t("app.savedOnly", { name: names }) }); go("/sources"); }} />;
  const accounts = (id: string, { sharedWith }: SourceApp) => [id, ...sharedWith.map((one) => one.id)].reduce((sum, one) => sum + (find(one)?.accounts ?? 0), 0);
  const visible = now?.services.filter(({ id, hidden }) => !hidden || now.sources.some(({ provider }) => provider.id === id)) ?? [], hiddenCount = now?.services.filter(({ hidden }) => hidden).length ?? 0;
  const done = (value: Sources, tone: "success" | "info", text: string) => { shown(value); setManaging(null); setTold({ tone, text }); };
  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <header><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></header>
      {returned && (back || cards.answer) && <Notice tone={returned.outcome === "refused" ? "info" : "danger"}>{returned.outcome === "refused" && back?.on && back.accounts === 0 ? t("app.cancelled", { name: back.name }) : t(`returned.${returned.outcome}`, { name: backName ?? "" })}</Notice>}
      {told && <Notice tone={told.tone}>{told.text}</Notice>}
      {!mayWrite && <ReadsOnly>{t(now?.sources.some(({ sync, ended }) => !ended && sync.reason === "readsOnly") ? "readsOnlyAll" : "readsOnly")}</ReadsOnly>}
      {problem && (mayWrite || problem !== "notAllowed") && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {cards.answer?.ok === false && <McpFailed problem={cards.answer.problem} name="" action={<Button onClick={cards.retry}>{t("retry")}</Button>} />}
      {!answer || !cards.answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Problem problem={answer.problem} name="" action={<Button onClick={retry}>{t("retry")}</Button>} />
        : <List services={visible} sources={answer.value.sources} cards={registered}
          renderMcp={(card, whoseToo) => mcp && <McpSourceCard key={card.id} card={card} whoseToo={whoseToo} administers={answer.value.administers} mayWrite={mayWrite} busy={busy} problem={mcpProblem?.id === card.id ? mcpProblem.problem : null} server={mcp} run={(ask) => runMcp(card.id, ask)} />}
          renderCard={(service, sources) => (
          <ServiceCard key={service.id} service={service} sources={sources} administers={answer.value.administers} mayWrite={mayWrite} busy={busy} onConnect={() => connect(service.id)} onManage={() => { setTold(null); setManaging(service.id); }}
            onAsk={(message) => run(service, () => server.ask(service.id, message))} onForget={(id) => run(service, () => server.forget(service.id, id))} onReject={(id, reason) => run(service, () => server.reject(service.id, id, reason))} />
        )} />}
      {now && cards.answer && visible.length === 0 && registered.length === 0 && <p className="rounded-card border border-line bg-surface px-6 py-10 text-center text-body text-muted">{t("nothingShown")}</p>}
      {now?.administers && hiddenCount > 0 && <p className="flex flex-wrap items-center gap-x-3 text-control text-muted">{t("hiddenCount", { count: hiddenCount })}<Link href="/settings/sources" className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4 xl:min-h-0">{t("builtIn.choose")}</Link></p>}
      {now && cards.answer && <Wishes server={server} all={now} registerHref={mcp ? "/settings/sources/new" : null} mayWrite={mayWrite} onChanged={shown} />}
      {managed && (
        <Dialog title={t("app.title", { name: makerOf(managed) })} closeLabel={t("close")} onClose={() => setManaging(null)}>
          <WithApp server={server} service={managed}>{(app) => <AppEditor server={server} service={managed} app={app} accounts={(one) => accounts(managed.id, one)} onSaved={(value) => done(value, "success", t("app.saved"))} onStopped={(value, names) => done(value, "info", t("app.stopped", { name: names }))} />}</WithApp>
        </Dialog>
      )}
    </div>
  );
}

/** What the team has together, and below it what everybody connects alone. The services cognee brings along are all of the second kind. */
export function SourcesByAccount({ services, sources, renderCard, cards, renderMcp }: SourceListProps) {
  const shared = cards.filter(({ whose }) => whose === "team"), own = cards.filter(({ whose }) => whose === "each");
  return (
    <>
      {shared.length > 0 && <Kind of="shared">{shared.map((one) => renderMcp(one))}</Kind>}
      {own.length + services.length > 0 && <Kind of="own">{own.map((one) => renderMcp(one))}{services.map((one) => renderCard(one, sources.filter(({ provider }) => provider.id === one.id)))}</Kind>}
    </>
  );
}
function Kind({ of, children }: { of: "shared" | "own"; children: ReactNode }) {
  const t = useTranslations("mcp");
  return <section aria-label={t(of)} className="grid gap-3"><div><h2 className="text-heading">{t(of)}</h2><p className="text-control text-muted">{t(`${of}Note`)}</p></div><div className="grid items-start gap-4 lg:grid-cols-2">{children}</div></section>;
}
