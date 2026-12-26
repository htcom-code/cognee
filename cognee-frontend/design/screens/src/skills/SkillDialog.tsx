import { Button, Checkbox, Dialog, Input, Notice, Textarea } from "@cognee-ui/core";
import { useId, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { nameIn, savedName, type SkillDetails, type SkillProblem, type Skills, type SkillServer } from "./types";

interface Props {
  server: SkillServer;
  all: Skills;
  /** A skill that is there already. Its text is changed where it is, or with `into` it is copied to some of those datasets. */
  from?: SkillDetails;
  into?: Skills["datasets"] | null;
  onClose: () => void;
  onAdded: (value: { skills: Skills; failed: string[] }) => void;
}

/** A new skill, a new text for one, or the same one for more datasets. */
export function SkillDialog({ server, all, from, into, onClose, onAdded }: Props) {
  const t = useTranslations("skills"), id = useId(), file = useRef<HTMLInputElement>(null);
  const places = from && !into ? [] : into ?? all.datasets.filter((one) => one.mayAdd);
  const [name, setName] = useState(from?.name ?? ""), [text, setText] = useState(from?.text ?? "");
  const [chosen, setChosen] = useState<string[]>(from && !into ? [from.dataset.id] : places.length === 1 ? [places[0].id] : []);
  const [busy, setBusy] = useState(false), [told, setTold] = useState<SkillProblem | "noName" | "noText" | "noDataset" | null>(null);
  const saved = from ? from.name : savedName(name), same = from ? [] : all.skills.filter((one) => one.name.normalize("NFC") === saved && chosen.includes(one.dataset.id));
  const beside = [...new Set(same.filter((one) => !one.replaceable).map((one) => one.dataset.name))], replaced = [...new Set(same.filter((one) => one.replaceable).map((one) => one.dataset.name))];

  async function read(given: File | undefined) {
    if (!given) return;
    const content = await given.text();
    setText(content); setTold(null);
    if (!name.trim()) setName(nameIn(content));
  }
  async function save() {
    if (busy) return;
    if (!saved) return setTold("noName");
    if (!text.trim()) return setTold("noText");
    if (chosen.length === 0) return setTold("noDataset");
    setBusy(true); setTold(null);
    const answer = await server.add({ name: saved, text, datasetIds: chosen });
    if (answer.ok) return onAdded(answer.value);
    setBusy(false); setTold(answer.problem);
  }

  return (
    <Dialog title={!from ? t("add") : t(into ? "copyNamed" : "changeNamed", { name: from.name })} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} onClick={() => void save()}>{t(from && !into ? "save" : replaced.length > 0 ? "replace" : "addDo")}</Button></>}>
      <div className="grid gap-5">
        {told && <Notice tone="danger">{t(`problems.${told}`)}</Notice>}
        {!from && <div className="grid gap-1.5"><label htmlFor={`${id}n`} className="text-control font-semibold">{t("name")}</label><Input id={`${id}n`} autoComplete="off" value={name} aria-describedby={`${id}s`} onChange={(event) => { setName(event.target.value); setTold(null); }} /><p id={`${id}s`} className="text-caption text-muted">{saved && saved !== name ? t("savedAs", { name: saved }) : t("nameNote")}</p></div>}
        {!into && (
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2"><label htmlFor={`${id}t`} className="flex-1 text-control font-semibold">{t("text")}</label><input ref={file} type="file" hidden accept=".md,.markdown,.txt" aria-label={t("fromFile")} onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ""; }} /><Button onClick={() => file.current?.click()}>{t("fromFile")}</Button></div>
            <Textarea id={`${id}t`} rows={10} value={text} aria-describedby={`${id}x`} onChange={(event) => { setText(event.target.value); setTold(null); }} /><p id={`${id}x`} className="text-caption text-muted">{t("textNote")}</p>
          </div>
        )}
        {places.length > 0 && (
          <fieldset className="grid gap-1"><legend className="mb-1 text-control font-semibold">{t("datasets")}</legend>
            {places.map((one) => <label key={one.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-control"><Checkbox checked={chosen.includes(one.id)} onCheckedChange={(on) => { setTold(null); setChosen(on === true ? [...chosen, one.id] : chosen.filter((other) => other !== one.id)); }} /><span className="min-w-0 break-words">{one.name}</span></label>)}
          </fieldset>
        )}
        {replaced.length > 0 && <Notice tone="warning">{t("replaces", { names: replaced.join(", ") })}</Notice>}
        {beside.length > 0 && <Notice tone="warning">{t("beside", { names: beside.join(", ") })}</Notice>}
      </div>
    </Dialog>
  );
}
