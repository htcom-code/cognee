import { Badge, Button, cn, Notice } from "@cognee-ui/core";
import { ExternalLink } from "lucide-react";
import { useTranslations } from "use-intl";
import { ReadsOnly } from "../requests/ReadsOnly";
import { linkButton } from "../shell/link-button";
import { Markdown } from "../shell/Markdown";
import { useAgo } from "../shell/time";
import { McpMark } from "./parts";
import type { Write, WriteAsk } from "./types";

/** Lines that went and lines that came. Good for the short changes a model makes. */
export function linesOf(before: string, after: string): { kind: "same" | "gone" | "new"; text: string }[] {
  const a = before.split("\n"), b = after.split("\n"), long = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) long[i][j] = a[i] === b[j] ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
  const lines: ReturnType<typeof linesOf> = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { lines.push({ kind: "same", text: a[i] }); i++; j++; }
    else if (i < a.length && (j === b.length || long[i + 1][j] >= long[i][j + 1])) lines.push({ kind: "gone", text: a[i++] });
    else lines.push({ kind: "new", text: b[j++] });
  }
  return lines;
}

function Changes({ name, before, after }: { name: string; before: string; after: string }) {
  const t = useTranslations("mcp");
  return <ul aria-label={name} className="overflow-hidden rounded-control border border-line text-control">{linesOf(before, after).map(({ kind, text }, at) => <li key={at} className={cn("flex gap-2 px-3 py-1", kind === "gone" && "bg-danger-soft text-danger", kind === "new" && "bg-success-soft text-success")}><span aria-hidden className="w-3 shrink-0">{kind === "gone" ? "−" : kind === "new" ? "+" : ""}</span>{kind !== "same" && <span className="sr-only">{t(kind === "gone" ? "lineGone" : "lineNew")}</span>}<span className="min-w-0 whitespace-pre-wrap break-words">{text || " "}</span></li>)}</ul>;
}

/** Where to, as whom and with which tool. The person is answerable for it, so it always stands there. */
function Where({ ask: { source, account, whose, what, visibility, place, tool } }: { ask: WriteAsk }) {
  const t = useTranslations("mcp");
  const lines: [string, string][] = [[t("whereTo"), place ? `${source.name}, ${place}` : source.name], [t("asWhom"), account === null ? t(whose === "team" ? "cardTeam" : "ownAccount") : t(whose === "team" ? "asTeam" : "asOwn", { account })], ...(visibility ? [[t("visibility.name"), t(`visibility.${what === "new" ? "new" : "change"}.${visibility}`)] as [string, string]] : []), [t("withTool"), tool]];
  return <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-control">{lines.map(([name, value]) => <div key={name} className="contents"><dt className="text-muted">{name}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}</dl>;
}

const Values = ({ name, of }: { name: string; of: WriteAsk["values"] }) => <dl aria-label={name} className="grid gap-x-4 gap-y-1 rounded-control border border-line px-4 py-3 text-control sm:grid-cols-[max-content_minmax(0,1fr)]">{of.map(({ name, value }) => <div key={name} className="contents"><dt className="font-mono text-muted">{name}</dt><dd className="min-w-0 whitespace-pre-wrap break-words max-sm:mb-1">{value}</dd></div>)}</dl>;

function What({ ask: { title, titleBefore, text, before, values, what } }: { ask: WriteAsk }) {
  const t = useTranslations("mcp"), minor = values.filter((one) => one.minor), open = values.filter((one) => !one.minor), others = t("otherValues", { count: minor.length });
  return (
    <div className="grid min-w-0 gap-2">
      {title && (titleBefore ? <><p aria-hidden className="text-caption text-muted">{t("titleChanges")}</p><Changes name={t("titleChanges")} before={titleBefore} after={title} />{text !== null && <p aria-hidden className="text-caption text-muted">{t("textOf")}</p>}</> : <p className="break-words text-body font-semibold">{title}</p>)}
      {what === "change" && (text === null ? <p className="text-control">{t("textStays")}</p> : before === null ? <Notice tone="info">{t("noBefore")}</Notice> : <Changes name={t("changes")} before={before} after={text} />)}
      {text !== null && (what !== "change" || before === null) && <Markdown text={text} under={3} breaks className="rounded-control border border-line px-4 py-3" />}
      {open.length > 0 && <Values name={t("values")} of={open} />}
      {minor.length > 0 && <details><summary className="min-h-11 cursor-pointer content-center text-caption text-muted">{others}</summary><Values name={others} of={minor} /></details>}
    </div>
  );
}

export const WriteText = ({ ask }: { ask: WriteAsk }) => <><Where ask={ask} /><What ask={ask} /></>;

export interface WriteProps {
  write: Write;
  /** What was decided and has no answer yet. */
  deciding: "yes" | "no" | null;
  /** Why it is still undecided, although somebody decided. */
  problem: string | null;
  onDecide: (yes: boolean) => void;
}
export const waitsForYes = ({ state }: Write) => state === "waiting" || state === "writing";
export const useWriteSays = ({ what, source: { name }, tool }: WriteAsk) => { const t = useTranslations("mcp"); return { title: t(`wants.${what}`, { name, tool }), yes: t(`yes.${what}`), done: t(`did.${what}`, { name }) }; };

export function WriteHitch({ write, problem }: Pick<WriteProps, "write" | "problem">) {
  const t = useTranslations("mcp");
  return <>{problem ? <Notice tone="danger">{problem}</Notice> : write.moved && <Notice tone="warning">{t("movedOn", { name: write.source.name })}</Notice>}{!write.mayApprove && write.state === "waiting" && <ReadsOnly>{t("mayNotApprove")}</ReadsOnly>}</>;
}

export function WriteButtons({ write, deciding, onDecide }: WriteProps) {
  const t = useTranslations("mcp"), says = useWriteSays(write), writing = deciding === "yes" || write.state === "writing";
  return <><Button busy={deciding === "no"} disabled={writing} onClick={() => onDecide(false)}>{t("no")}</Button>{(write.mayApprove || writing) && <Button variant="primary" busy={writing} disabled={deciding === "no"} onClick={() => onDecide(true)}>{says.yes}</Button>}</>;
}

/** What came of it stands in the place of the question, and stays in the conversation. */
export function WriteDecided({ write, deciding, problem, onDecide }: WriteProps) {
  const t = useTranslations("mcp"), says = useWriteSays(write), { state, source, tool, href, reason } = write, name = source.name;
  // What was not written has the title it had. The other one of the two stands below it.
  const not = state === "rejected" || state === "refused", title = not ? write.titleBefore ?? write.title : write.title;
  const other = write.titleBefore && write.title && t(not ? "titleWanted" : "titleWas", { title: not ? write.title : write.titleBefore });
  if (state === "refused") return <div className="grid gap-2"><Notice tone="danger" action={<span className="flex flex-wrap gap-2"><Button busy={deciding === "no"} disabled={deciding === "yes"} onClick={() => onDecide(false)}>{t("giveUp")}</Button>{write.mayApprove && <Button busy={deciding === "yes"} disabled={deciding === "no"} onClick={() => onDecide(true)}>{t("retry")}</Button>}</span>}>{title && <span className="block break-words font-semibold">{title}</span>}{other && <span className="block break-words">{other}</span>}{t(reason?.trim() ? "writeFailed" : "writeStopped", { name })}{reason?.trim() && <span className="mt-1 block whitespace-pre-wrap break-words">{t("theirReason", { name, reason: reason.trim() })}</span>}</Notice>{problem && <Notice tone="danger">{problem}</Notice>}{!write.mayApprove && <ReadsOnly>{t("mayNotApprove")}</ReadsOnly>}</div>;
  const kind = state === "done" ? "done" : state === "unknown" ? "unknown" : "rejected";
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-surface px-4 py-3">
      <McpMark of={source} />
      <div className="min-w-0 flex-1 basis-48"><p className="flex flex-wrap items-center gap-2 text-control font-semibold"><span className="min-w-0 break-words">{title ?? tool}</span><Badge tone={kind === "done" ? "success" : kind === "unknown" ? "warning" : "plain"}>{t(kind === "done" ? "approved" : kind === "unknown" ? "maybeDone" : "rejected")}</Badge></p>{other && <p className="break-words text-control text-muted">{other}</p>}<p className="text-control text-muted">{kind === "done" ? [says.done, write.what === "change" && write.text === null && t("textStayed"), t("recorded")].filter(Boolean).join(" ") : t(kind === "unknown" ? "maybeNote" : "notWritten", { name })}</p></div>
      {href && <a href={href} target="_blank" rel="noreferrer" className={cn(linkButton(false), "gap-2")}><ExternalLink aria-hidden className="size-4" />{t(kind === "unknown" ? "lookThere" : "openThere", { name })}</a>}
    </div>
  );
}

/** All of it stands in the answer, so that nothing is approved that was not in sight. */
export function WriteApproval(props: WriteProps) {
  const { write } = props, t = useTranslations("mcp"), ago = useAgo(), says = useWriteSays(write);
  if (!waitsForYes(write)) return <WriteDecided {...props} />;
  return (
    <section aria-label={says.title} className="grid min-w-0 gap-4 rounded-card border border-line-strong bg-surface p-4">
      <div className="flex items-center gap-3"><McpMark of={write.source} /><div className="min-w-0 flex-1"><h3 className="break-words text-control font-semibold">{says.title}</h3><p className="text-caption text-muted">{t("askedAgo", { ago: ago(write.askedAt) })}</p></div></div>
      <WriteHitch {...props} />
      <WriteText ask={write} />
      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3"><WriteButtons {...props} /></div>
    </section>
  );
}
