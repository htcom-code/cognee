import { Badge, Button, cn, Loading, Notice, SearchInput } from "@cognee-ui/core";
import { Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import { DATASET_TABS, DatasetHead, type DatasetsLayoutProps, type DatasetTab } from "./DatasetsPage";
import type { Dataset } from "./types";
import type { DatasetWorkServer } from "./work";
import { BuildLine, DeleteDataset, Documents, mayEdit, MethodForm, SharedWith, Topics, useAdding, useContents } from "./work-parts";

/** The list has the whole width, and an open dataset is a page of its own with tabs. */
export function FullPage({ datasets, datasetId, tab, work, onCreate, reader, onShare, onChanged, onGone }: DatasetsLayoutProps) {
  const t = useTranslations("datasets");
  const open = datasets.find(({ id }) => id === datasetId);
  if (open) return <Opened key={open.id} dataset={open} tab={tab} work={work} onShare={() => onShare(open)} onChanged={onChanged} onGone={onGone} />;
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-wrap items-center gap-3"><h1 className="flex-1 text-title">{t("title")}</h1>{onCreate && <Button variant="primary" onClick={onCreate}><Plus aria-hidden className="size-4" />{t("create")}</Button>}</div>
      {datasetId && <div className="mb-5"><Notice tone="warning">{t("gone")}</Notice></div>}
      {reader && <div className="mb-5">{reader}</div>}
      {datasets.length > 0 ? <List datasets={datasets} onShare={onShare} /> : onCreate && (
        <div className="rounded-card border border-line bg-surface px-6 py-14 text-center"><h2 className="text-heading">{t("empty")}</h2><p className="mx-auto mt-1 max-w-md text-body text-muted">{t("emptyNote")}</p></div>
      )}
    </div>
  );
}

function List({ datasets, onShare }: Pick<DatasetsLayoutProps, "datasets" | "onShare">) {
  const t = useTranslations("datasets"), ago = useAgo(), { Link } = useApp(), [query, setQuery] = useState("");
  const found = datasets.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="grid gap-3">
      <SearchInput className="max-w-sm" aria-label={t("find")} placeholder={t("find")} value={query} onChange={(event) => setQuery(event.target.value)} />
      <ul aria-label={t("list")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
        {found.map((one) => (
          <li key={one.id} className="flex items-center gap-2 pr-2">
            <Link href={`/datasets/${one.id}`} className="min-w-0 flex-1 rounded-control px-4 py-3 lg:flex lg:items-center lg:gap-4">
              <span className="min-w-0 flex-1"><span className="block break-words text-body font-semibold">{one.name}</span><span className="mt-0.5 block break-words text-caption text-muted">{one.owner.isYou ? t("ownerYou") : t("owner", { email: one.owner.email })}</span></span>
              <span className="mt-1.5 flex flex-wrap gap-1.5 lg:mt-0 lg:w-44"><SharedWith dataset={one} />{!one.owner.isYou && <Badge>{t("yourLevel", { level: t(`levels.${one.level}`) })}</Badge>}</span>
              <span className="mt-1.5 block text-caption text-muted lg:mt-0 lg:w-56">{t("documentCount", { count: one.documentCount })} · {ago(one.updatedAt)}</span>
            </Link>
            <span className="w-11 shrink-0">{one.mayShare && <Button variant="ghost" size="icon" aria-label={t("shareNamed", { name: one.name })} onClick={() => onShare(one)}><UserPlus aria-hidden className="size-5" /></Button>}</span>
          </li>
        ))}
        {found.length === 0 && <li className="px-4 py-8 text-center text-control text-muted">{t("notFound", { query })}</li>}
      </ul>
    </div>
  );
}

function Opened({ dataset, work, tab: asked, onShare, onChanged, onGone }: { dataset: Dataset; work: DatasetWorkServer; tab: DatasetTab; onShare: () => void; onChanged: () => void; onGone: () => void }) {
  const t = useTranslations("work"), { Link } = useApp(), open = useContents(work, dataset.id);
  const tabs = DATASET_TABS.filter((one) => one !== "method" || mayEdit(dataset)), tab = tabs.includes(asked) ? asked : "documents";
  const changed = (value: Parameters<typeof open.changed>[0]) => { open.changed(value); onChanged(); };
  const adding = useAdding({ dataset, server: work, onChanged: changed, onPartly: () => { open.look(); onChanged(); } });
  const props = { dataset, server: work, onChanged: changed };
  return (
    <article className="mx-auto grid max-w-5xl gap-5" {...adding.drop}>
      <DatasetHead alone dataset={dataset} onShare={onShare} />
      <nav aria-label={dataset.name} className="flex gap-1 border-b border-line">
        {tabs.map((one) => <Link key={one} href={`/datasets/${dataset.id}${one === "documents" ? "" : `/${one}`}`} aria-current={one === tab ? "page" : undefined} className={cn("-mb-px flex min-h-11 min-w-11 items-center justify-center border-b-2 px-2 text-control sm:px-3", one === tab ? "border-primary font-semibold" : "border-transparent text-muted")}>{t(`tabs.${one}`)}</Link>)}
      </nav>
      {!open.answer ? <Loading>{t("loading")}</Loading> : !open.answer.ok ? <Notice tone="danger" action={<Button onClick={open.retry}>{t("retry")}</Button>}>{t(`problems.${open.answer.problem}`, { most: "", kinds: "" })}</Notice> : (
        <>
          <BuildLine {...props} contents={open.answer.value} />
          {adding.status}
          {tab === "documents" && <Documents columns {...props} contents={open.answer.value} buttons={adding.buttons} over={adding.over} />}
          {tab === "topics" && (open.answer.value.build.total === 0 ? <p className="text-control text-muted">{t("empty")}</p> : <div className="rounded-card border border-line bg-surface p-5"><Topics alone contents={open.answer.value} /></div>)}
          {tab === "method" && <><div className="rounded-card border border-line bg-surface p-5"><MethodForm {...props} /></div><DeleteDataset dataset={dataset} server={work} onGone={onGone} /></>}
        </>
      )}
      {adding.dialog}
    </article>
  );
}
