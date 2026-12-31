import { Badge, Button, cn, Input, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft, Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { CopyText, Field } from "../connections/parts";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useFresh } from "../shell/time";
import { OpenService, Problem } from "./AppParts";
import { placeOf, SourceMark } from "./parts";
import type { AppProblem, Returned, SlackState, SourceApp, SourceProblem, Sources, SourcesServer } from "./types";

export const SLACK_GUIDE = "/sources/slack/guide";
const SLACK = { id: "slack", name: "Slack" };

/** On the page of an account of Slack: that people can ask there too, and where to read how. */
export function SlackLine({ server }: { server: SourcesServer }) {
  const x = useTranslations("sources.slack"), { Link } = useApp(), { answer } = useAnswer(() => server.slack(), "slack");
  return (
    <section aria-label={x("title")} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="min-w-0 flex-1 basis-64"><h2 className="flex flex-wrap items-center gap-2 text-heading">{x("title")}{answer?.ok && !(answer.value.hears && answer.value.linked) && <Badge tone="warning">{x("notReady")}</Badge>}</h2><p className="mt-0.5 max-w-prose text-control text-muted">{x("note")}</p></div>
      <Link href={SLACK_GUIDE} className={linkButton(false)}>{x("open")}</Link>
    </section>
  );
}

interface Props { server: SourcesServer; all: Sources; mayWrite: boolean; /** Why somebody came back from Slack without being linked. */ outcome: Returned["outcome"] | null; onChanged: (all: Sources) => void }

/** How to ask cognee inside Slack, one thing after the other. Whoever does not run the server sees only what is theirs to do. */
export function SlackGuide({ server, all, mayWrite, outcome, onChanged }: Props) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), { Link } = useApp(), { answer, retry, look, show } = useAnswer(() => server.slack(), "slack");
  useFresh(look);
  // With several accounts the person knows which one.
  const own = all.sources.filter(({ provider, ended }) => provider.id === SLACK.id && !ended), home = own.length === 1 ? placeOf(own[0]) : "/sources";
  const state = answer?.ok ? answer.value : null, hidden = all.services.some(({ id, hidden: off }) => id === SLACK.id && off);
  return (
    <article className="mx-auto grid max-w-3xl grid-cols-1 gap-5">
      <Link href={home} className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{own.length === 1 ? SLACK.name : t("back")}</Link>
      <header className="flex items-start gap-3"><SourceMark provider={SLACK} /><div className="min-w-0 flex-1"><h1 className="text-title">{x("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{x("note")}</p>{state?.linked && <p className="mt-2"><Badge tone="success">{x("ownLinked")}</Badge></p>}</div></header>
      {outcome && answer && !state?.linked && <NotLinked server={server} outcome={outcome} />}
      {!answer ? <Loading>{t("loading")}</Loading>
        : answer.ok ? null
        : answer.problem === "gone" ? <NotUsed administers={all.administers} hidden={hidden} />
        : <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>}
      {state && (
        <ol className="grid grid-cols-1 gap-4 [counter-reset:step]">
          {all.administers ? <AppSteps server={server} state={state} onSaved={(now) => { onChanged(now); look(); }} /> : !state.hears && <Step title={x("steps.secret")}><Notice tone="warning">{x("deafMember")}</Notice></Step>}
          <Step title={x("steps.channels")}><p className="text-control">{x("channelsNote")}</p>{mayWrite && (own.length > 0 || !hidden) && <Link href={home} className={cn(linkButton(false), "justify-self-start")}>{x(own.length > 0 ? "channels" : "connectFirst")}</Link>}</Step>
          <Step title={x("steps.own")} done={state.linked}><OwnAccount server={server} linked={state.linked} hidden={hidden} onChanged={(value) => show({ ok: true, value })} /></Step>
          <Step title={x("steps.ask")}><Phrases /></Step>
        </ol>
      )}
    </article>
  );
}

/** Only the first two get better by going there again. */
function NotLinked({ server, outcome }: { server: SourcesServer; outcome: Returned["outcome"] }) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  async function again() {
    setBusy(true); setProblem(null);
    const said = await server.linkSlack();
    setBusy(false);
    if (!said.ok) setProblem(said.problem);
  }
  const helps = outcome === "refused" || outcome === "failed";
  return <Notice tone={problem || !(outcome === "refused") ? "danger" : "info"} action={helps && <Button busy={busy} onClick={() => void again()}>{t("retry")}</Button>}>{problem ? t(`problems.${problem}`) : x(`returned.${outcome}`)}</Notice>;
}

function NotUsed({ administers, hidden }: { administers: boolean; hidden: boolean }) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), { Link } = useApp();
  // The page that sets up an app does not open for a hidden service.
  const [href, label, text] = !administers ? ["/sources", t("back"), x("notUsedMember")] : hidden ? ["/settings/sources", t("builtIn.choose"), x("notUsedHidden")] : ["/sources/slack", t("app.prepareNamed", { name: SLACK.name }), x("notUsed")];
  return <Notice tone="info" action={<Link href={href} className={linkButton(false)}>{label}</Link>}>{text}</Notice>;
}

/** Its number comes from the place it has. */
function Step({ title, done = false, children }: { title: string; done?: boolean; children: ReactNode }) {
  const x = useTranslations("sources.slack");
  return (
    <li className="grid grid-cols-1 gap-3 rounded-card border border-line bg-surface p-4 [counter-increment:step] sm:p-5">
      <h2 className="flex items-center gap-3 text-heading"><span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-caption", done ? "bg-success-soft text-success" : "bg-sunken before:content-[counter(step)]")}>{done && <Check className="size-3.5" />}</span><span className="min-w-0">{title}</span>{done && <span className="sr-only">{x("done")}</span>}</h2>
      <div className="grid grid-cols-1 gap-3">{children}</div>
    </li>
  );
}

/** Slack asks the server at once when the settings are saved there, and is only answered with the signing secret. So that comes first. */
function AppSteps({ server, state: { hears }, onSaved }: { server: SourcesServer; state: SlackState; onSaved: (all: Sources) => void }) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), { answer, retry } = useAnswer(() => server.app(SLACK.id), "app slack");
  const waits = !answer ? <Loading>{t("loading")}</Loading> : !answer.ok && <Problem problem={answer.problem} name={SLACK.name} action={<Button onClick={retry}>{t("retry")}</Button>} />, app = answer?.ok ? answer.value : null;
  return (
    <>
      <Step title={x("steps.secret")} done={hears}>{hears ? <p className="text-control">{x("hears")}</p> : <Secret server={server} app={app} onSaved={onSaved} />}</Step>
      <Step title={x("steps.app")}>
        {waits}
        {app && (app.manifest === null ? <Notice tone="warning">{x("noManifest")}</Notice> : <><p className="text-control">{x("appNote")}</p><CopyText code long label={x("manifest")} value={app.manifest} /><p className="text-control text-muted">{x("reach")}</p><OpenService app={app} name={SLACK.name} /></>)}
      </Step>
    </>
  );
}

function Secret({ server, app, onSaved }: { server: SourcesServer; app: SourceApp | null; onSaved: (all: Sources) => void }) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), [value, setValue] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<AppProblem | null>(null);
  async function save() {
    setBusy(true); setProblem(null);
    const said = await server.saveApp(SLACK.id, { signingSecret: value.trim() });
    setBusy(false);
    if (said.ok) onSaved(said.value); else setProblem(said.problem);
  }
  return (
    <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (value.trim()) void save(); }}>
      <Notice tone="warning">{x("deaf")}</Notice>
      {problem && <Problem problem={problem} name={SLACK.name} />}
      <Field label={x("signingSecret")} note={x("whereSecret")}>{(id) => <Input id={id} name="slack signingSecret" type="password" autoComplete="new-password" spellCheck={false} value={value} onChange={(event) => { setProblem(null); setValue(event.target.value); }} />}</Field>
      <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" busy={busy} disabled={!value.trim()}>{t("save")}</Button>{app && <OpenService app={app} name={SLACK.name} />}</div>
    </form>
  );
}

function OwnAccount({ server, linked, hidden, onChanged }: { server: SourcesServer; linked: boolean; hidden: boolean; onChanged: (state: SlackState) => void }) {
  const t = useTranslations("sources"), x = useTranslations("sources.slack"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  async function change() {
    setBusy(true); setProblem(null);
    const said = linked ? await server.unlinkSlack() : await server.linkSlack();
    setBusy(false);
    if (!said.ok) setProblem(said.problem); else if (said.value) onChanged(said.value);
  }
  return (
    <>
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60"><p className="flex flex-wrap items-center gap-2 text-control font-semibold">{x("own")}<Badge tone={linked ? "success" : "warning"}>{x(linked ? "linked" : "notLinked")}</Badge></p><p className="mt-0.5 max-w-prose text-control text-muted">{x(linked ? "linkedNote" : hidden ? "hiddenNow" : "notLinkedNote")}</p></div>
        {(linked || !hidden) && <Button variant={linked ? "secondary" : "primary"} busy={busy} onClick={() => void change()}>{x(linked ? "unlink" : "link")}</Button>}
      </div>
    </>
  );
}

/** What Slack understands: these words in every language. Only the blank to fill in is named in the language of the person. */
const PHRASES = { ask: { words: "@cognee", blank: "question" }, direct: null, remember: { words: "@cognee remember", blank: "text" }, forget: { words: "@cognee forget" }, help: { words: "@cognee help" } } as const;
const ORDER = ["ask", "direct", "remember", "forget", "help"] as const;
function Phrases() {
  const x = useTranslations("sources.slack");
  const written = (one: (typeof ORDER)[number]) => { const phrase = PHRASES[one]; return !phrase ? x("directName") : "blank" in phrase ? `${phrase.words} <${x(`blanks.${phrase.blank}`)}>` : phrase.words; };
  return (
    <div className="grid gap-2">
      <h3 className="text-control font-semibold">{x("phrases")}</h3>
      <dl className="divide-y divide-line border-y border-line">
        {ORDER.map((one) => <div key={one} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-5"><dt className={cn("break-words text-control font-semibold sm:col-span-2", PHRASES[one] && "font-mono")}>{written(one)}</dt><dd className="text-control text-muted sm:col-span-3">{x(`does.${one}`)}</dd></div>)}
      </dl>
    </div>
  );
}
