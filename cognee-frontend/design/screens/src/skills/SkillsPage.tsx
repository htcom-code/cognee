import { Badge, Button, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { Plus } from "lucide-react";
import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { SkillDialog } from "./SkillDialog";
import { SkillPage } from "./SkillPage";
import type { Skill, Skills, SkillServer } from "./types";

/** How the skills are put in order. What a skill is and what is done with it is the same in each. */
export interface SkillListProps { skills: Skill[] }
export interface SkillsPageProps {
  server: SkillServer;
  /** Both from the address, `/skills/<datasetId>/<skillId>`. Null for the list. */
  open: { datasetId: string; skillId: string } | null;
  List?: ComponentType<SkillListProps>;
}

export function SkillsPage({ server, open, List = SkillsByDataset }: SkillsPageProps) {
  const t = useTranslations("skills"), { go } = useApp(), { answer, retry, show } = useAnswer(() => server.list(), "skills");
  const [adding, setAdding] = useState(false), [find, setFind] = useState(""), [failed, setFailed] = useState<string[]>([]);
  const shown = (value: Skills) => show({ ok: true, value });
  const added = (value: { skills: Skills; failed: string[] }) => { setAdding(false); setFailed(value.failed); shown(value.skills); };
  const notIn = failed.length > 0 && <Notice tone="danger">{t("failed", { names: failed.join(", ") })}</Notice>;
  if (answer?.ok && open) return <SkillPage key={`${open.datasetId} ${open.skillId}`} server={server} {...open} all={answer.value} notIn={notIn} onAdded={added} onGone={(value) => { shown(value); go("/skills"); }} />;
  const mayAdd = answer?.ok && answer.value.datasets.some((one) => one.mayAdd), word = find.trim().normalize("NFC").toLowerCase();
  const found = answer?.ok ? answer.value.skills.filter(({ name, note, tags }) => [name, note, ...tags].some((one) => one.normalize("NFC").toLowerCase().includes(word))) : [];
  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <header className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1 basis-72"><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></div>{mayAdd && <Button variant="primary" onClick={() => setAdding(true)}><Plus aria-hidden className="size-4" />{t("add")}</Button>}</header>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice> : (
        <>
          {notIn}
          {answer.value.unread.length > 0 && <Notice tone="warning" action={<Button onClick={retry}>{t("retry")}</Button>}>{t("unread", { names: answer.value.unread.join(", ") })}</Notice>}
          {answer.value.skills.length === 0 ? <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("empty")}</h2><p className="mx-auto mt-1 max-w-md text-body text-muted">{t(answer.value.datasets.length === 0 ? "noDatasets" : mayAdd ? "emptyNote" : "emptyReader")}</p></div> : (
            <>
              <SearchInput className="max-w-sm" aria-label={t("find")} placeholder={t("find")} value={find} onChange={(event) => setFind(event.target.value)} />
              {found.length === 0 ? <p role="status" className="px-4 py-8 text-center text-control text-muted">{t("noneFound", { find })}</p> : <List skills={found} />}
            </>
          )}
        </>
      )}
      {adding && answer?.ok && <SkillDialog server={server} all={answer.value} onClose={() => setAdding(false)} onAdded={added} />}
    </div>
  );
}

export function SkillLink({ skill }: { skill: Skill }) {
  const t = useTranslations("skills"), { Link } = useApp();
  return (
    <Link href={`/skills/${skill.dataset.id}/${encodeURIComponent(skill.id)}`} className="block min-h-11 min-w-0 flex-1 rounded-control px-4 py-3">
      <span className="flex flex-wrap items-center gap-2 text-body font-semibold"><span className="min-w-0 break-words">{skill.name}</span>{!skill.active && <Badge tone="warning">{t("inactive")}</Badge>}</span>
      <span className="mt-0.5 line-clamp-2 break-words text-control text-muted">{skill.note || t("noNote")}</span>
    </Link>
  );
}

/** The datasets one after another, each with its skills. The same name stands in every dataset that has it. */
export function SkillsByDataset({ skills }: SkillListProps) {
  const datasets = [...new Map(skills.map(({ dataset }) => [dataset.id, dataset])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="grid gap-6">
      {datasets.map(({ id, name }) => (
        <section key={id} aria-label={name} className="grid gap-2"><h2 className="break-words text-heading">{name}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{skills.filter(({ dataset }) => dataset.id === id).map((one) => <li key={one.id} className="flex"><SkillLink skill={one} /></li>)}</ul>
        </section>
      ))}
    </div>
  );
}
