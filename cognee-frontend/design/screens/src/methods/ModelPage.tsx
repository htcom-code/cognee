import { Badge, Button, Checkbox, Dialog, Input, Loading, Notice, Select } from "@cognee-ui/core";
import { ArrowLeft, Plus } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAnswer, useApp } from "../shell/context";
import { emptyType, faultsOf, MethodTrouble, useAsk, type TypesProps } from "./parts";
import { TypesInWords } from "./TypesInWords";
import type { EntityType, GraphModel, MethodsServer } from "./types";

export interface ModelPageProps {
  server: MethodsServer;
  /** From the address. "new" for one that does not exist yet. */
  modelId: string;
  /** How the types are shown and chosen. */
  Types?: ComponentType<TypesProps>;
}

export function ModelPage({ server, modelId, Types = TypesInWords }: ModelPageProps) {
  const t = useTranslations("methods"), { Link } = useApp();
  const { answer, retry } = useAnswer(async () => modelId === "new" ? { ok: true as const, value: null } : server.model(modelId), `model ${modelId}`);
  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <Link href="/settings/methods" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("title")}</Link>
      {answer?.ok ? <Editor key={modelId} saved={answer.value} server={server} Types={Types} /> : <><h1 className="text-title">{t("model")}</h1>{answer ? <MethodTrouble problem={answer.problem} retry={answer.problem === "gone" ? undefined : retry} /> : <Loading>{t("loading")}</Loading>}</>}
    </div>
  );
}

function Editor({ saved: first, server, Types }: { saved: GraphModel | null; server: MethodsServer; Types: ComponentType<TypesProps> }) {
  const t = useTranslations("methods"), { busy, problem, run } = useAsk();
  const [saved, setSaved] = useState(first), [name, setName] = useState(first?.name ?? ""), [types, setTypes] = useState<EntityType[]>(first?.types ?? []);
  const [open, setOpen] = useState<string | null>(null), [tried, setTried] = useState(false), [proposing, setProposing] = useState(false), [done, setDone] = useState(false);
  const faults = faultsOf(types), changed = name.trim() !== (saved?.name ?? "") || types !== (saved?.types ?? types) || (!saved && types.length > 0);
  const users = saved?.datasets ?? [];
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [changed]);
  const change = (next: EntityType[]) => { setTypes(next); setDone(false); };
  function save() {
    setTried(true);
    setDone(false);
    if (!name.trim() || types.length === 0 || faults.size > 0) return;
    void run(() => server.saveModel({ id: saved?.id ?? null, name: name.trim(), types }), (model) => { setSaved(model); setName(model.name); setTypes(model.types); setTried(false); setDone(true); });
  }
  const add = () => { const type = emptyType(); change([...types, type]); setOpen(type.id); };
  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 flex-1 basis-60 break-words text-title">{saved?.name ?? t("newModel")}</h1>
        {changed && <Badge tone="warning">{t("notSaved")}</Badge>}
        <Button variant="primary" busy={busy} disabled={!changed} onClick={save}>{t("save")}</Button>
      </header>
      <MethodTrouble problem={problem} />
      {tried && (types.length === 0 || faults.size > 0) && <Notice tone="danger">{t(types.length === 0 ? "noTypesYet" : "fixFirst")}</Notice>}
      {done && <Notice tone="success">{users.length > 0 ? t("savedUsed", { names: users.join(", ") }) : t("savedModel")}</Notice>}
      {changed && users.length > 0 && <Notice tone="warning">{t("usedBy", { names: users.join(", ") })}</Notice>}
      <div className="grid max-w-md gap-1.5"><Field label={t("name")}>{(id) => <Input id={id} value={name} maxLength={80} onChange={(event) => { setName(event.target.value); setDone(false); }} />}</Field>{tried && !name.trim() && <p className="text-caption text-danger">{t("faults.missing")}</p>}</div>
      <section aria-label={t("types")} className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2"><h2 className="flex-1 text-heading">{t("types")} <span className="text-control font-normal text-muted">{types.length}</span></h2><Button onClick={() => setProposing(true)}>{t("propose")}</Button><Button onClick={add}><Plus aria-hidden className="size-4" />{t("addType")}</Button></div>
        {types.length > 0 ? <Types types={types} onChange={change} faults={faults} tried={tried} open={open} setOpen={setOpen} />
          : <div className="rounded-card border border-dashed border-line-strong px-6 py-10 text-center"><p className="text-body font-semibold">{t("noTypes")}</p><p className="mx-auto mt-1 max-w-md text-control text-muted">{t("noTypesNote")}</p></div>}
      </section>
      {proposing && <Propose server={server} replaces={types.length > 0} onClose={() => setProposing(false)} onTypes={(next) => { change(next); setOpen(null); setProposing(false); }} />}
    </>
  );
}

/** The language model reads some documents and says which types are in them. */
function Propose({ server, replaces, onTypes, onClose }: { server: MethodsServer; replaces: boolean; onTypes: (types: EntityType[]) => void; onClose: () => void }) {
  const t = useTranslations("methods"), { busy, problem, run } = useAsk();
  const { answer, retry } = useAnswer(() => server.datasets(), "datasets");
  const [dataset, setDataset] = useState<string | null>(null), [ticked, setTicked] = useState<string[]>([]);
  const id = dataset ?? (answer?.ok ? answer.value[0]?.id ?? null : null);
  return (
    <Dialog title={t("proposeTitle")} description={t("proposeNote")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!id || ticked.length === 0} onClick={() => id && void run(() => server.proposeTypes(id, ticked), onTypes)}>{t("proposeDo", { count: ticked.length })}</Button></>}>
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

function Samples({ server, datasetId, ticked, onTick }: { server: MethodsServer; datasetId: string; ticked: string[]; onTick: (ids: string[]) => void }) {
  const t = useTranslations("methods"), { answer, retry } = useAnswer(() => server.documents(datasetId), `samples ${datasetId}`);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <MethodTrouble problem={answer.problem} retry={retry} />;
  if (answer.value.documents.length === 0) return <p className="text-body text-muted">{t("noDocuments")}</p>;
  return (
    <fieldset className="grid gap-1">
      <legend className="text-control font-semibold">{t("documents")}</legend>
      {answer.value.documents.map(({ id, name }) => <label key={id} className="flex min-h-11 items-center gap-3 text-control xl:min-h-9"><Checkbox checked={ticked.includes(id)} onCheckedChange={(on) => onTick(on ? [...ticked, id] : ticked.filter((one) => one !== id))} /><span className="min-w-0 break-words">{name}</span></label>)}
      {answer.value.hasMore && <p className="text-caption text-muted">{t("newestOnly")}</p>}
    </fieldset>
  );
}
