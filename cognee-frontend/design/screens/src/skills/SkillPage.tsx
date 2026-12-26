import { Badge, Button, cn, Dialog, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft, ExternalLink, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { SkillDialog } from "./SkillDialog";
import type { SkillDetails, SkillProblem, Skills, SkillServer } from "./types";

interface Props { server: SkillServer; datasetId: string; skillId: string; all: Skills; notIn: ReactNode; onAdded: (value: { skills: Skills; failed: string[] }) => void; onGone: (all: Skills) => void }

/** One skill: its text, what it says about itself, and the other datasets that have one of this name. */
export function SkillPage({ server, datasetId, skillId, all, notIn, onAdded, onGone }: Props) {
  const t = useTranslations("skills"), { Link } = useApp(), { answer, retry, refresh } = useAnswer(() => server.read(datasetId, skillId), "skill");
  const [open, setOpen] = useState<"change" | "copy" | "delete" | null>(null), skill = answer?.ok ? answer.value : null;
  const others = skill ? all.skills.filter((one) => one.name === skill.name && one.id !== skill.id) : [];
  const may = (id: string) => all.datasets.some((one) => one.id === id && one.mayAdd), rest = all.datasets.filter((one) => one.mayAdd && one.id !== datasetId && !others.some(({ dataset }) => dataset.id === one.id));
  const added = (value: Parameters<Props["onAdded"]>[0]) => { setOpen(null); onAdded(value); refresh(); };
  return (
    <article className="mx-auto grid max-w-5xl gap-5">
      <Link href="/skills" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72"><h1 className="break-words text-title">{skill?.name ?? t("skill")}</h1>{skill && <p className="mt-1 max-w-prose break-words text-body text-muted">{skill.note || t("noNote")}</p>}{skill && !skill.active && <p className="mt-2"><Badge tone="warning">{t("inactive")}</Badge></p>}</div>
        {skill && <div className="flex flex-wrap items-center gap-2">
          {rest.length > 0 && <Button onClick={() => setOpen("copy")}>{t("copy")}</Button>}
          {skill.replaceable && may(datasetId) && <Button onClick={() => setOpen("change")}>{t("change")}</Button>}
          {skill.mayDelete && <Button variant="ghost" size="icon" aria-label={t("deleteNamed", { name: skill.name })} onClick={() => setOpen("delete")}><Trash2 aria-hidden className="size-4" /></Button>}
        </div>}
      </header>
      {notIn}
      {skill && !skill.replaceable && may(datasetId) && <p className="text-control text-muted">{t("elsewhere")}</p>}
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "gone" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-label={t("text")} className="rounded-card border border-line bg-surface p-4 sm:p-6">{answer.value.text.trim() ? <p className="max-w-prose whitespace-pre-wrap break-words text-body">{answer.value.text}</p> : <p className="text-control text-muted">{t("noText")}</p>}</section>
          <Facts skill={answer.value} others={others} />
        </div>
      )}
      {skill && (open === "change" || open === "copy") && <SkillDialog server={server} all={all} from={skill} into={open === "copy" ? rest : null} onClose={() => setOpen(null)} onAdded={added} />}
      {skill && open === "delete" && <DeleteSkill skill={skill} server={server} left={others.length} onClose={() => setOpen(null)} onGone={onGone} />}
    </article>
  );
}

/** An address comes with the skill, from whoever wrote it. Only those of the web are made into links. */
function Away({ address, children }: { address: string | null; children: string }) {
  return address && /^https?:\/\//i.test(address) ? <a href={address} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 underline underline-offset-4 xl:min-h-0"><span className="min-w-0 break-all">{children}</span><ExternalLink aria-hidden className="size-3.5 shrink-0" /></a> : <>{children}</>;
}

function Facts({ skill, others }: { skill: SkillDetails; others: Skills["skills"] }) {
  const t = useTranslations("skills"), { Link } = useApp(), { maintainer, tools, tags, version, license, source } = skill;
  const facts: ["tools" | "tags" | "maintainer" | "version" | "license" | "source", ReactNode][] = [["tools", tools.join(", ")], ["tags", tags.join(", ")], ["maintainer", maintainer && <Away address={maintainer.address}>{maintainer.name}</Away>], ["version", version], ["license", license], ["source", source && <Away address={source}>{source}</Away>]];
  return (
    <div className="grid gap-5">
      <section aria-label={t("in")} className="grid gap-2"><h2 className="text-heading">{t("in")}</h2>
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{[skill, ...others].map((one, at) => <li key={one.id}><Link href={`/skills/${one.dataset.id}/${encodeURIComponent(one.id)}`} aria-current={at === 0 ? "page" : undefined} className={cn("flex min-h-11 items-center px-3 py-2 text-control", at === 0 && "bg-selected font-semibold")}><span className="min-w-0 break-words">{one.dataset.name}</span></Link></li>)}</ul>
        {others.length > 0 && <p className="text-caption text-muted">{t("ownText")}</p>}
      </section>
      {facts.some(([, value]) => value) && <dl className="grid gap-3 text-control">{facts.map(([key, value]) => value && <div key={key}><dt className="text-caption text-muted">{t(`facts.${key}`)}</dt><dd className="break-words">{value}</dd></div>)}</dl>}
    </div>
  );
}

function DeleteSkill({ skill, server, left, onClose, onGone }: { skill: SkillDetails; server: SkillServer; left: number; onClose: () => void; onGone: (all: Skills) => void }) {
  const t = useTranslations("skills"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SkillProblem | null>(null);
  async function go() {
    setBusy(true);
    const answer = await server.remove(skill.dataset.id, skill.id);
    if (answer.ok) return onGone(answer.value);
    setBusy(false); setProblem(answer.problem);
  }
  return (
    <Dialog title={t("deleteQuestion", { name: skill.name })} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void go()}>{t("delete")}</Button></>}>
      <div className="grid gap-4">{problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}<p className="text-body">{t("deleteNote", { dataset: skill.dataset.name })} {left > 0 && t("deleteOthers", { count: left })}</p></div>
    </Dialog>
  );
}
