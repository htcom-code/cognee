import { Badge, Button, cn, Loading, Notice, SearchInput, Select } from "@cognee-ui/core";
import { Plus, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { STAYS } from "../shell/stays";
import { DatasetHead, type DatasetsLayoutProps, type DatasetTab } from "./DatasetsPage";
import type { Dataset } from "./types";
import type { BuildState, DatasetWorkServer, KeptFiles } from "./work";
import { BuildLine, DeleteDataset, Documents, mayEdit, MethodForm, SharedWith, Topics, useAdding, useContents } from "./work-parts";

const SORTED = ["ready", "building", "attention", "empty"] as const;
type Sorted = (typeof SORTED)[number];
/** What somebody can do something about stands out: files that did not arrive, and a graph that does not have all there is. */
const sortOf = (state: BuildState, kept?: KeptFiles): Sorted => (kept && !kept.sending ? "attention" : state === "failed" || state === "outdated" || state === "behind" ? "attention" : state);

/** The list stays, and the open dataset is beside it. In a narrow window one takes the place of the other. */
export function Beside({ datasets, datasetId, tab, work, onCreate, reader, kept, onKept, onShare, onChanged, onGone }: DatasetsLayoutProps) {
  const t = useTranslations("datasets"), [query, setQuery] = useState(""), [sort, setSort] = useState<Sorted | "all">("all");
  const keptOf = (id: string) => kept.find(({ datasetId: of }) => of === id), told = datasets.some(({ state }) => state);
  const isOf = (one: Sorted) => ({ id, state }: Dataset) => state !== undefined && sortOf(state, keptOf(id)) === one;
  const found = datasets.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())).filter(sort === "all" ? () => true : isOf(sort));
  // Without one in the address the first is open, and stays so when another one comes in above it.
  const [first, setFirst] = useState<string | null>(null), open = datasets.find(({ id }) => id === (datasetId ?? first)) ?? (datasetId === null ? datasets[0] : undefined), shown = datasetId === null ? open?.id ?? null : null;
  useEffect(() => setFirst(shown), [shown]);
  const hidden = datasetId !== null && "max-lg:hidden";
  return (
    <div className="mx-auto max-w-7xl">
      <div className={cn("flex flex-wrap items-center gap-3 lg:mb-5", datasetId === null && "mb-5")}><h1 className={cn("flex-1 text-title", datasetId !== null && "max-lg:sr-only")}>{t("title")}</h1>{onCreate && <Button variant="primary" className={cn(hidden)} onClick={onCreate}><Plus aria-hidden className="size-4" />{t("create")}</Button>}</div>
      {reader && <div className={cn("mb-5", hidden)}>{reader}</div>}
      {datasets.length === 0 ? onCreate && <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("empty")}</h2><p className="mx-auto mt-1 max-w-md text-body text-muted">{t("emptyNote")}</p></div> : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <section aria-label={t("list")} className={cn("min-w-0", STAYS, hidden)}>
            <div className="mb-3 flex flex-wrap gap-2">
              <SearchInput aria-label={t("find")} placeholder={t("find")} value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 basis-48" />
              {told && <Select aria-label={t("state")} value={sort} onChange={setSort} options={[{ value: "all" as const, label: t("states.all") }, ...SORTED.map((value) => ({ value, label: `${t(`states.${value}`)} ${datasets.filter(isOf(value)).length}` }))]} />}
            </div>
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {found.map((dataset) => <Row key={dataset.id} dataset={dataset} open={dataset === open} kept={keptOf(dataset.id)} onShare={() => onShare(dataset)} />)}
              {found.length === 0 && <li className="px-4 py-8 text-center text-control text-muted">{sort === "all" ? t("notFound", { query }) : query.trim() ? t("notFoundInState", { query }) : t("noneInState")}</li>}
            </ul>
          </section>
          <div className={cn("min-w-0", datasetId === null && "max-lg:hidden")}>{open ? <Pane key={open.id} dataset={open} tab={tab} work={work} kept={keptOf(open.id)} onKept={onKept} onShare={() => onShare(open)} onChanged={onChanged} onGone={onGone} /> : <Notice tone="warning">{t("gone")}</Notice>}</div>
        </div>
      )}
    </div>
  );
}

function Row({ dataset, open, kept, onShare }: { dataset: Dataset; open: boolean; kept?: KeptFiles; onShare: () => void }) {
  const t = useTranslations("datasets");
  const { Link } = useApp();
  return (
    <li className={cn("flex items-center gap-2 pr-2", open && "lg:bg-selected lg:text-on-selected")}>
      <Link href={`/datasets/${dataset.id}`} aria-current={open ? "true" : undefined} className="min-w-0 flex-1 rounded-control px-4 py-3">
        <span className="block font-semibold text-body">{dataset.name}</span>
        <span className={cn("mt-0.5 block text-caption text-muted", open && "lg:text-on-selected")}>
          {dataset.owner.isYou ? t("ownerYou") : t("owner", { email: dataset.owner.email })} · {t("documentCount", { count: dataset.documentCount })}
        </span>
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {dataset.state && dataset.state !== "ready" && dataset.state !== "empty" && <Badge tone={dataset.state === "failed" ? "danger" : dataset.state === "building" ? "plain" : "warning"}>{t(`stateOf.${dataset.state}`)}</Badge>}
          {kept && !kept.sending && <Badge tone="warning">{t("notSent", { count: kept.names.length })}</Badge>}
          <SharedWith dataset={dataset} />
          {!dataset.owner.isYou && <Badge>{t("yourLevel", { level: t(`levels.${dataset.level}`) })}</Badge>}
        </span>
      </Link>
      {dataset.mayShare && (
        <Button variant="ghost" size="icon" aria-label={t("shareNamed", { name: dataset.name })} onClick={onShare}><UserPlus aria-hidden className="size-5" /></Button>
      )}
    </li>
  );
}

/** Everything of one dataset under one another, with the way to each part in sight. An address with a part of it goes to that part. */
function Pane({ dataset, tab, work, kept, onKept, onShare, onChanged, onGone }: { dataset: Dataset; tab: DatasetTab; work: DatasetWorkServer; kept?: KeptFiles; onKept: () => Promise<void>; onShare: () => void; onChanged: () => void; onGone: () => void }) {
  const t = useTranslations("work"), open = useContents(work, dataset.id);
  const changed = (value: Parameters<typeof open.changed>[0]) => { open.changed(value); onChanged(); };
  const adding = useAdding({ dataset, server: work, kept, onKept, onChanged: changed, onPartly: () => { open.look(); onChanged(); } });
  const props = { dataset, server: work, onChanged: changed };
  // The open dataset is asked more often than the list, which is told when the two differ.
  const state = open.answer?.ok ? open.answer.value.build.state : undefined, tell = useRef(onChanged);
  tell.current = onChanged;
  useEffect(() => { if (state && dataset.state && state !== dataset.state) tell.current(); }, [state]);
  const { Link } = useApp(), parts = useRef<Partial<Record<DatasetTab, HTMLDivElement | null>>>({}), ready = !!open.answer?.ok;
  // Unfolded here and not by the address, so that what was chosen and not saved stays when somebody looks at another part.
  const show = (to: DatasetTab) => { const part = parts.current[to], fold = part?.querySelector("details"); if (to === "method" && fold) fold.open = true; part?.scrollIntoView?.({ block: "start" }); };
  useEffect(() => { if (ready && tab !== "documents") show(tab); }, [ready, tab]);
  return (
    <article className="flex flex-col gap-6 rounded-card border border-line bg-surface p-4 sm:p-5" {...adding.drop}>
      <DatasetHead dataset={dataset} onShare={onShare} />
      {!open.answer ? <Loading>{t("loading")}</Loading> : !open.answer.ok ? <Notice tone="danger" action={<Button onClick={open.retry}>{t("retry")}</Button>}>{t(`problems.${open.answer.problem}`, { most: "", kinds: "" })}</Notice> : (
        <>
          {open.answer.value.build.total > 0 && <nav aria-label={t("parts")} className="sticky top-16 z-10 -mx-4 flex flex-wrap gap-x-5 border-b border-line bg-surface px-4 sm:-mx-5 sm:px-5">
            {(["documents", "topics", "method"] as const).filter((one) => one !== "method" || mayEdit(dataset)).map((one) => <Link key={one} href={`/datasets/${dataset.id}${one === "documents" ? "" : `/${one}`}`} onClick={() => show(one)} className="flex min-h-11 min-w-11 items-center text-control font-semibold text-primary">{t(one === "method" ? "tabs.method" : one)}</Link>)}
          </nav>}
          <BuildLine {...props} contents={open.answer.value} />
          {adding.status}
          <div ref={(at) => { parts.current.documents = at; }} className="scroll-mt-32"><Documents {...props} contents={open.answer.value} buttons={adding.buttons} over={adding.over} /></div>
          <div ref={(at) => { parts.current.topics = at; }} className="scroll-mt-32"><Topics datasetId={dataset.id} contents={open.answer.value} /></div>
          {mayEdit(dataset) && <div ref={(at) => { parts.current.method = at; }} className="scroll-mt-32 border-t border-line pt-4"><details><summary className="min-h-11 cursor-pointer content-center text-control font-semibold">{t("tabs.method")}</summary><div className="grid gap-6 pt-3"><MethodForm {...props} /><DeleteDataset dataset={dataset} server={work} onGone={onGone} /></div></details></div>}
        </>
      )}
      {adding.dialog}
    </article>
  );
}
