import { Badge, Button, cn, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { Plus, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { DatasetHead, type DatasetsLayoutProps, type DatasetTab } from "./DatasetsPage";
import type { Dataset } from "./types";
import type { DatasetWorkServer } from "./work";
import { BuildLine, DeleteDataset, Documents, mayEdit, MethodForm, SharedWith, Topics, useAdding, useContents } from "./work-parts";

/** The list stays, and the open dataset is beside it. In a narrow window one takes the place of the other. */
export function Beside({ datasets, datasetId, tab, work, onCreate, reader, onShare, onChanged, onGone }: DatasetsLayoutProps) {
  const t = useTranslations("datasets"), [query, setQuery] = useState("");
  const found = datasets.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
  const open = datasets.find(({ id }) => id === datasetId) ?? (datasetId === null ? datasets[0] : undefined), hidden = datasetId !== null && "max-lg:hidden";
  return (
    <div className="mx-auto max-w-7xl">
      <div className={cn("flex flex-wrap items-center gap-3 lg:mb-5", datasetId === null && "mb-5")}><h1 className={cn("flex-1 text-title", datasetId !== null && "max-lg:sr-only")}>{t("title")}</h1>{onCreate && <Button variant="primary" className={cn(hidden)} onClick={onCreate}><Plus aria-hidden className="size-4" />{t("create")}</Button>}</div>
      {reader && <div className={cn("mb-5", hidden)}>{reader}</div>}
      {datasets.length === 0 ? onCreate && <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("empty")}</h2><p className="mx-auto mt-1 max-w-md text-body text-muted">{t("emptyNote")}</p></div> : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <section aria-label={t("list")} className={cn("min-w-0", hidden)}>
            <SearchInput aria-label={t("find")} placeholder={t("find")} value={query} onChange={(event) => setQuery(event.target.value)} className="mb-3" />
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {found.map((dataset) => <Row key={dataset.id} dataset={dataset} open={dataset === open} onShare={() => onShare(dataset)} />)}
              {found.length === 0 && <li className="px-4 py-8 text-center text-control text-muted">{t("notFound", { query })}</li>}
            </ul>
          </section>
          <div className={cn("min-w-0", datasetId === null && "max-lg:hidden")}>{open ? <Pane key={open.id} dataset={open} tab={tab} work={work} onShare={() => onShare(open)} onChanged={onChanged} onGone={onGone} /> : <Notice tone="warning">{t("gone")}</Notice>}</div>
        </div>
      )}
    </div>
  );
}

function Row({ dataset, open, onShare }: { dataset: Dataset; open: boolean; onShare: () => void }) {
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

/** Everything of one dataset under one another. An address with a part of it goes to that part. */
function Pane({ dataset, tab, work, onShare, onChanged, onGone }: { dataset: Dataset; tab: DatasetTab; work: DatasetWorkServer; onShare: () => void; onChanged: () => void; onGone: () => void }) {
  const t = useTranslations("work"), open = useContents(work, dataset.id);
  const changed = (value: Parameters<typeof open.changed>[0]) => { open.changed(value); onChanged(); };
  const adding = useAdding({ dataset, server: work, onChanged: changed, onPartly: () => { open.look(); onChanged(); } });
  const props = { dataset, server: work, onChanged: changed };
  const part = useRef<HTMLDivElement>(null), ready = !!open.answer?.ok;
  useEffect(() => { if (ready && tab !== "documents") part.current?.scrollIntoView?.({ block: "start" }); }, [ready, tab]);
  return (
    <article className="grid gap-6 rounded-card border border-line bg-surface p-4 sm:p-5" {...adding.drop}>
      <DatasetHead dataset={dataset} onShare={onShare} />
      {!open.answer ? <Loading>{t("loading")}</Loading> : !open.answer.ok ? <Notice tone="danger" action={<Button onClick={open.retry}>{t("retry")}</Button>}>{t(`problems.${open.answer.problem}`, { most: "", kinds: "" })}</Notice> : (
        <>
          <BuildLine {...props} contents={open.answer.value} />
          {adding.status}
          <Documents {...props} contents={open.answer.value} buttons={adding.buttons} over={adding.over} />
          <div ref={tab === "topics" ? part : undefined} className="scroll-mt-20"><Topics contents={open.answer.value} /></div>
          {mayEdit(dataset) && <div ref={tab === "method" ? part : undefined} className="scroll-mt-20 border-t border-line pt-4"><details key={tab} open={tab === "method"}><summary className="min-h-11 cursor-pointer content-center text-control font-semibold">{t("tabs.method")}</summary><div className="grid gap-6 pt-3"><MethodForm {...props} /><DeleteDataset dataset={dataset} server={work} onGone={onGone} /></div></details></div>}
        </>
      )}
      {adding.dialog}
    </article>
  );
}
