import { Badge, Button, Checkbox, Dialog, Input, Loading, Notice, SearchInput, Select } from "@cognee-ui/core";
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAnswer, useApp } from "../shell/context";
import { useAskBeforeLeaving } from "../shell/leaving";
import { emptyType, faultsOf, MethodTrouble, useAsk, type TypesProps } from "./parts";
import { TypesOnMap } from "./TypesOnMap";
import type { EntityType, GraphModel, MethodsServer } from "./types";

export interface ModelPageProps {
  server: MethodsServer;
  /** From the address. "new" for one that does not exist yet. */
  modelId: string;
  /** How the types are shown and chosen. */
  Types?: ComponentType<TypesProps>;
}

export function ModelPage({ server, modelId, Types = TypesOnMap }: ModelPageProps) {
  const t = useTranslations("methods"), { Link, go } = useApp();
  // What was made here gets its own address and stays open as it is.
  const [made, setMade] = useState<string | null>(null), opened = modelId === made ? "new" : modelId;
  const { answer, retry } = useAnswer(async () => opened === "new" ? { ok: true as const, value: null } : server.model(opened), `model ${opened}`);
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <Link href="/settings/methods" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("title")}</Link>
      {answer?.ok ? <Editor key={opened} saved={answer.value} server={server} Types={Types} onMade={(id) => { setMade(id); go(`/settings/methods/model/${encodeURIComponent(id)}`, "replace"); }} /> : <><h1 className="text-title">{t("model")}</h1>{answer ? <MethodTrouble problem={answer.problem} retry={answer.problem === "gone" ? undefined : retry} /> : <Loading>{t("loading")}</Loading>}</>}
    </div>
  );
}

function Editor({ saved: first, server, Types, onMade }: { saved: GraphModel | null; server: MethodsServer; Types: ComponentType<TypesProps>; onMade: (id: string) => void }) {
  const t = useTranslations("methods"), { busy, problem, run } = useAsk();
  const [saved, setSaved] = useState(first), [name, setName] = useState(first?.name ?? ""), [types, setTypes] = useState<EntityType[]>(first?.types ?? []);
  const [open, setOpen] = useState<string | null>(null), [tried, setTried] = useState(false), [proposing, setProposing] = useState(false), [done, setDone] = useState(false);
  const faults = faultsOf(types), changed = name.trim() !== (saved?.name ?? "") || types !== (saved?.types ?? types) || (!saved && types.length > 0);
  const users = saved?.datasets ?? [];
  const asking = useAskBeforeLeaving(changed);
  const change = (next: EntityType[]) => { setTypes(next); setDone(false); };
  // Whoever is stopped goes on in the first field that has to be corrected.
  const form = useRef<HTMLDivElement>(null), [stopped, setStopped] = useState(0);
  useEffect(() => { if (stopped > 0) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [stopped]);
  function save() {
    setTried(true);
    setDone(false);
    if (!name.trim() || types.length === 0 || faults.size > 0) {
      const wrong = types.filter((type) => [type, ...type.properties, ...type.relations].some(({ id }) => faults.has(id)));
      if (wrong.length > 0 && !wrong.some(({ id }) => id === open)) setOpen(wrong[0].id);
      return setStopped((count) => count + 1);
    }
    void run(() => server.saveModel({ id: saved?.id ?? null, name: name.trim(), types }), (model) => { setSaved(model); setName(model.name); setTypes(model.types); setTried(false); setDone(true); if (!saved) onMade(model.id); });
  }
  const add = () => { const type = emptyType(); change([...types, type]); setOpen(type.id); };
  return (
    <div ref={form} className="grid gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 flex-1 basis-60 break-words text-title">{saved?.name ?? t("newModel")}</h1>
        {changed && <Badge tone="warning">{t("notSaved")}</Badge>}
        <Button variant="primary" busy={busy} disabled={!changed} onClick={save}>{t("save")}</Button>
      </header>
      <MethodTrouble problem={problem} />
      {tried && (types.length === 0 || faults.size > 0) && <Notice tone="danger">{t(types.length === 0 ? "noTypesYet" : "fixFirst")}</Notice>}
      {done && <Notice tone="success">{users.length > 0 ? t("savedUsed", { names: users.join(", ") }) : t("savedModel")}</Notice>}
      {changed && users.length > 0 && <Notice tone="warning">{t("usedBy", { names: users.join(", ") })}</Notice>}
      <div className="grid max-w-md gap-1.5"><Field label={t("name")}>{(id) => <Input id={id} value={name} maxLength={80} {...(tried && !name.trim() && { "aria-invalid": true, "aria-describedby": "model-name-fault" })} onChange={(event) => { setName(event.target.value); setDone(false); }} />}</Field>{tried && !name.trim() && <p id="model-name-fault" className="text-caption text-danger">{t("faults.missing")}</p>}</div>
      <section aria-label={t("types")} className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2"><h2 className="flex-1 text-heading">{t("types")} <span className="text-control font-normal text-muted">{types.length}</span></h2><Button onClick={() => setProposing(true)}>{t("propose")}</Button><Button onClick={add}><Plus aria-hidden className="size-4" />{t("addType")}</Button></div>
        {types.length > 0 ? <Types types={types} onChange={change} faults={faults} tried={tried} open={open} setOpen={setOpen} />
          : <div className="rounded-card border border-dashed border-line-strong px-6 py-10 text-center"><p className="text-body font-semibold">{t("noTypes")}</p><p className="mx-auto mt-1 max-w-md text-control text-muted">{t("noTypesNote")}</p></div>}
      </section>
      {asking}
      {proposing && <Propose server={server} replaces={types.length > 0} onClose={() => setProposing(false)} onTypes={(next) => { change(next); setOpen(null); setProposing(false); }} />}
    </div>
  );
}

type Sample = { id: string; name: string };

/** The language model reads some documents and says which types are in them. */
function Propose({ server, replaces, onTypes, onClose }: { server: MethodsServer; replaces: boolean; onTypes: (types: EntityType[]) => void; onClose: () => void }) {
  const t = useTranslations("methods"), { busy, problem, run } = useAsk();
  const { answer, retry } = useAnswer(() => server.datasets(), "datasets");
  const [dataset, setDataset] = useState<string | null>(null), [ticked, setTicked] = useState<Sample[]>([]);
  const id = dataset ?? (answer?.ok ? answer.value[0]?.id ?? null : null);
  return (
    <Dialog title={t("proposeTitle")} description={t("proposeNote")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!id || ticked.length === 0} onClick={() => id && void run(() => server.proposeTypes(id, ticked.map((one) => one.id)), onTypes)}>{t("proposeDo", { count: ticked.length })}</Button></>}>
      <div className="grid gap-4">
        <MethodTrouble problem={problem} />
        {replaces && <Notice tone="warning">{t("replaces")}</Notice>}
        {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <MethodTrouble problem={answer.problem} retry={retry} /> : !id ? <p className="text-body text-muted">{t("noDatasets")}</p> : (
          <>
            <Select aria-label={t("dataset")} className="w-full" value={id} onChange={(next) => { setDataset(next); setTicked([]); }} options={answer.value.map((one) => ({ value: one.id, label: one.name }))} />
            <Samples key={id} server={server} datasetId={id} ticked={ticked} onTick={setTicked} />
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The documents, found by name. What is chosen stays in sight, whatever is looked for next. */
function Samples({ server, datasetId, ticked, onTick }: { server: MethodsServer; datasetId: string; ticked: Sample[]; onTick: (samples: Sample[]) => void }) {
  const t = useTranslations("methods"), [find, setFind] = useState(""), word = find.trim(), { answer, retry, show } = useAnswer(() => server.documents(datasetId, { find: word, after: null }), `samples ${datasetId} ${word}`);
  const { busy, problem, run } = useAsk(), found = answer?.ok ? answer.value : null;
  const more = () => found && void run(() => server.documents(datasetId, { find: word, after: found.documents.at(-1)?.id ?? null }), (next) => show({ ok: true, value: { documents: [...found.documents, ...next.documents], hasMore: next.hasMore } }));
  const line = ({ id, name }: Sample) => <label key={id} className="flex min-h-11 items-center gap-3 text-control xl:min-h-9"><Checkbox checked={ticked.some((one) => one.id === id)} onCheckedChange={(on) => onTick(on ? [...ticked, { id, name }] : ticked.filter((one) => one.id !== id))} /><span className="min-w-0 break-words">{name}</span></label>;
  const others = found?.documents.filter(({ id }) => !ticked.some((one) => one.id === id)) ?? [];
  if (found && found.documents.length === 0 && !word) return <p className="text-body text-muted">{t("noDocuments")}</p>;
  return (
    <div className="grid gap-3">
      <SearchInput aria-label={t("findDocument")} placeholder={t("findDocument")} value={find} onChange={(event) => setFind(event.target.value)} />
      {ticked.length > 0 && <fieldset className="grid gap-1 rounded-card bg-sunken px-3 py-2"><legend className="sr-only">{t("chosenDocuments")}</legend>{ticked.map(line)}</fieldset>}
      <MethodTrouble problem={problem} />
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <MethodTrouble problem={answer.problem} retry={retry} />
        : others.length > 0 ? <fieldset className="grid gap-1 px-3"><legend className="sr-only">{t("documents")}</legend>{others.map(line)}</fieldset>
        : word && found?.documents.length === 0 && <p role="status" className="text-control text-muted">{t("noneFound", { word })}</p>}
      {found?.hasMore && <Button className="justify-self-center" busy={busy} onClick={more}>{t("more")}</Button>}
    </div>
  );
}
