import { Button, Dialog, Input, Loading, Notice, Select, Textarea } from "@cognee-ui/core";
import { ArrowLeft, ExternalLink, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useSize } from "../datasets/work-parts";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { useAgo } from "../shell/time";
import { MethodTrouble, useAsk } from "./parts";
import { ONTOLOGY_KINDS, type MethodLine, type OwnMethods, type MethodsServer } from "./types";

type Shown = { kind: "prompt"; prompt: OwnMethods["prompts"][number] | null } | { kind: "ontology" } | { kind: "remove"; from: keyof OwnMethods; line: MethodLine } | null;

/** The person's own models, prompts and ontologies. Which one a dataset uses is chosen in the dataset. */
export function MethodsPage({ server }: { server: MethodsServer }) {
  const t = useTranslations("methods"), { Link } = useApp(), size = useSize();
  const { answer, retry, show } = useAnswer(() => server.list(), "methods"), [shown, setShown] = useState<Shown>(null);
  const saved = (value: OwnMethods) => { show({ ok: true, value }); setShown(null); };
  const remove = (from: keyof OwnMethods) => (line: MethodLine) => setShown({ kind: "remove", from, line });
  const title = <><Link href="/settings" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("toSettings")}</Link><div><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")}</p></div></>;
  if (!answer?.ok) return <div className="mx-auto grid max-w-4xl gap-5">{title}{answer ? <MethodTrouble problem={answer.problem} retry={retry} /> : <Loading>{t("loading")}</Loading>}</div>;
  const { models, prompts, ontologies } = answer.value;
  return (
    <div className="mx-auto grid max-w-4xl gap-8">
      <div className="grid gap-3">{title}</div>
      <Group title={t("models")} note={t("modelsNote")} none={t("noModels")} lines={models} onRemove={remove("models")} add={<Link href="/settings/methods/model/new" className={linkButton(false)}><Plus aria-hidden className="mr-2 size-4" />{t("newModel")}</Link>}
        name={({ id, name }) => <Link href={`/settings/methods/model/${id}`} className="inline-flex min-h-11 min-w-11 items-center font-semibold underline underline-offset-4 xl:min-h-0">{name}</Link>} about={({ types }) => types.join(", ")} />
      <Group title={t("prompts")} note={t("promptsNote")} none={t("noPrompts")} lines={prompts} onRemove={remove("prompts")} add={<Button onClick={() => setShown({ kind: "prompt", prompt: null })}><Plus aria-hidden className="size-4" />{t("newPrompt")}</Button>}
        name={(prompt) => <button type="button" onClick={() => setShown({ kind: "prompt", prompt })} className="min-h-11 min-w-11 cursor-pointer text-left font-semibold underline xl:min-h-0 underline-offset-4">{prompt.name}</button>} about={({ text }) => <span className="line-clamp-2">{text}</span>} />
      <Group title={t("ontologies")} note={t("ontologiesNote")} none={t("noOntologies")} lines={ontologies} onRemove={remove("ontologies")} add={<Button onClick={() => setShown({ kind: "ontology" })}><Plus aria-hidden className="size-4" />{t("newOntology")}</Button>}
        name={({ name }) => <span className="font-semibold">{name}</span>} about={({ file, bytes, note, address }) => <>{note && <span className="block">{note}</span>}<a href={address} download className="inline-flex min-h-11 items-center gap-1.5 underline underline-offset-4 xl:min-h-0"><ExternalLink aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-all">{file}</span></a> · {size(bytes)}</>} />
      {shown?.kind === "prompt" && <PromptDialog server={server} prompt={shown.prompt} models={models} onSaved={saved} onClose={() => setShown(null)} />}
      {shown?.kind === "ontology" && <OntologyDialog server={server} onSaved={saved} onClose={() => setShown(null)} />}
      {shown?.kind === "remove" && <RemoveDialog server={server} {...shown} onSaved={saved} onClose={() => setShown(null)} />}
    </div>
  );
}

function Group<Line extends MethodLine>({ title, note, none, lines, add, name, about, onRemove }: { title: string; note: string; none: string; lines: Line[]; add: ReactNode; name: (line: Line) => ReactNode; about: (line: Line) => ReactNode; onRemove: (line: Line) => void }) {
  const t = useTranslations("methods"), ago = useAgo();
  return (
    <section aria-label={title} className="grid gap-3">
      <div className="flex flex-wrap items-start gap-3"><div className="min-w-0 flex-1 basis-60"><h2 className="text-heading">{title}</h2><p className="text-control text-muted">{note}</p></div>{add}</div>
      {lines.length === 0 ? <p className="rounded-card border border-dashed border-line-strong px-4 py-6 text-center text-control text-muted">{none}</p> : (
        <ul aria-label={title} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {lines.map((line) => (
            <li key={line.id} className="flex items-start gap-1 py-3 pl-4 pr-1">
              <div className="min-w-0 flex-1 text-control"><p className="break-words text-body">{name(line)}</p><div className="break-words text-muted">{about(line)}</div><p className="mt-1 break-words text-caption text-muted">{line.datasets.length ? t("usedIn", { names: line.datasets.join(", ") }) : t("notUsed")}{line.changedAt && ` · ${ago(line.changedAt)}`}</p></div>
              <Button variant="ghost" size="icon" aria-label={t("deleteNamed", { name: line.name })} onClick={() => onRemove(line)}><Trash2 aria-hidden className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface DialogProps { server: MethodsServer; onSaved: (methods: OwnMethods) => void; onClose: () => void }

function PromptDialog({ server, prompt, models, onSaved, onClose }: DialogProps & { prompt: OwnMethods["prompts"][number] | null; models: OwnMethods["models"] }) {
  const t = useTranslations("methods"), save = useAsk(), ask = useAsk();
  const [name, setName] = useState(prompt?.name ?? ""), [text, setText] = useState(prompt?.text ?? ""), [model, setModel] = useState(models[0]?.id ?? "");
  const users = prompt?.datasets ?? [];
  return (
    <Dialog wide title={prompt ? t("changePrompt") : t("newPrompt")} description={t("promptsNote")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={save.busy} disabled={!name.trim() || !text.trim() || (name.trim() === prompt?.name && text === prompt.text)} onClick={() => void save.run(() => server.savePrompt({ id: prompt?.id ?? null, name: name.trim(), text }), onSaved)}>{t("save")}</Button></>}>
      <div className="grid gap-4">
        <MethodTrouble problem={save.problem ?? ask.problem} />
        {users.length > 0 && text !== prompt?.text && <Notice tone="warning">{t("usedBy", { names: users.join(", ") })}</Notice>}
        <Field label={t("name")}>{(id) => <Input id={id} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />}</Field>
        <Field label={t("promptText")}>{(id) => <Textarea id={id} rows={10} value={text} onChange={(event) => setText(event.target.value)} />}</Field>
        {models.length > 0 && (
          <div className="grid gap-2 rounded-card border border-line bg-sunken p-4">
            <p className="text-control font-semibold">{t("fromModel")}</p><p className="text-caption text-muted">{t(text.trim() ? "fromModelReplaces" : "fromModelNote")}</p>
            <div className="flex flex-wrap gap-2"><Select aria-label={t("model")} className="min-w-0 max-w-full" value={model} onChange={setModel} options={models.map(({ id, name }) => ({ value: id, label: name }))} /><Button busy={ask.busy} onClick={() => void ask.run(() => server.proposePrompt(model), setText)}>{t("write")}</Button></div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function OntologyDialog({ server, onSaved, onClose }: DialogProps) {
  const t = useTranslations("methods"), { busy, problem, setProblem, run } = useAsk(), field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(""), [note, setNote] = useState(""), [file, setFile] = useState<File | null>(null);
  function choose(chosen: File | undefined) {
    if (!chosen) return;
    if (!ONTOLOGY_KINDS.some((kind) => chosen.name.toLowerCase().endsWith(kind))) return setProblem("wrongKind");
    setProblem(null);
    setFile(chosen);
    if (!name.trim()) setName(chosen.name.replace(/\.[^.]+$/, ""));
  }
  return (
    <Dialog title={t("newOntology")} description={t("ontologiesNote")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!name.trim() || !file} onClick={() => file && void run(() => server.addOntology({ name: name.trim(), note: note.trim(), file }), onSaved)}>{t("add")}</Button></>}>
      <div className="grid gap-4">
        <MethodTrouble problem={problem} />
        <div className="grid gap-1.5">
          <p className="text-control font-semibold">{t("file")}</p><p className="text-caption text-muted">{ONTOLOGY_KINDS.join(" ")}</p>
          <input ref={field} type="file" hidden aria-label={t("file")} accept={ONTOLOGY_KINDS.join(",")} onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }} />
          <div className="flex flex-wrap items-center gap-3"><Button onClick={() => field.current?.click()}>{t("chooseFile")}</Button><span className="min-w-0 break-all text-control">{file?.name}</span></div>
        </div>
        <Field label={t("name")} note={t("ontologyName")}>{(id) => <Input id={id} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />}</Field>
        <Field label={t("ontologyNote")}>{(id) => <Input id={id} value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />}</Field>
      </div>
    </Dialog>
  );
}

function RemoveDialog({ server, from, line, onSaved, onClose }: DialogProps & { from: keyof OwnMethods; line: MethodLine }) {
  const t = useTranslations("methods"), { busy, problem, run } = useAsk();
  return (
    <Dialog title={t("deleteQuestion", { name: line.name })} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => void run(() => server.remove(from, line.id), onSaved)}>{t("delete")}</Button></>}>
      <div className="grid gap-4"><MethodTrouble problem={problem} /><p className="text-body">{line.datasets.length ? t("deleteUsed", { names: line.datasets.join(", ") }) : t("deleteUnused")}</p></div>
    </Dialog>
  );
}
