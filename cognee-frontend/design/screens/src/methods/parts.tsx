import { Button, Input, Notice, Select, Textarea } from "@cognee-ui/core";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { ONTOLOGY_KINDS, type EntityType, type MethodsAnswer, type MethodsProblem, type Property, type PropertyKind, type Relation } from "./types";

/** Runs one thing at a time and keeps what went wrong. */
export function useAsk() {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<MethodsProblem | null>(null);
  async function run<Value>(ask: () => Promise<MethodsAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, setProblem, run };
}

export function MethodTrouble({ problem, retry }: { problem: MethodsProblem | null; retry?: () => void }) {
  const t = useTranslations("methods");
  return problem && <Notice tone="danger" action={retry && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${problem}`, { kinds: ONTOLOGY_KINDS.join(" ") })}</Notice>;
}

let made = 0;
export const freshId = () => `new-${Date.now()}-${made++}`;
export const emptyType = (): EntityType => ({ id: freshId(), name: "", note: "", properties: [], relations: [] });

export type NameFault = "missing" | "typeName" | "partName" | "taken";
const TYPE_NAME = /^[A-Z][A-Za-z0-9]*$/, PART_NAME = /^[a-z][A-Za-z0-9_]*$/;

/** What keeps the types from being saved, by the id of what has the wrong name. */
export function faultsOf(types: EntityType[]): Map<string, NameFault> {
  const faults = new Map<string, NameFault>();
  const judge = (all: { id: string; name: string }[], form: RegExp, fault: NameFault, taken: string[] = []) => {
    for (const { id, name } of all) {
      if (!name) faults.set(id, "missing");
      else if (!form.test(name)) faults.set(id, fault);
      else if (taken.includes(name) || all.some((other) => other.id !== id && other.name === name)) faults.set(id, "taken");
    }
  };
  judge(types, TYPE_NAME, "typeName");
  for (const { properties, relations } of types) judge([...properties, ...relations], PART_NAME, "partName", ["name", "is_type", "metadata"]);
  return faults;
}

export interface TypesProps {
  types: EntityType[];
  onChange: (types: EntityType[]) => void;
  faults: Map<string, NameFault>;
  /** After a try to save: names that are missing are told too. */
  tried: boolean;
  /** The type that is open, by its id. */
  open: string | null;
  setOpen: (id: string | null) => void;
}

const KINDS: PropertyKind[] = ["text", "number", "yesNo", "date", "oneOf"];

/** Everything about one type, to be changed. The same in every way of showing the types. */
export function TypeForm({ type, types, onChange, faults, tried }: Pick<TypesProps, "types" | "onChange" | "faults" | "tried"> & { type: EntityType }) {
  const t = useTranslations("methods");
  const put = (change: Partial<EntityType>) => onChange(types.map((one) => one.id === type.id ? { ...one, ...change } : one));
  const property = (id: string, change: Partial<Property>) => put({ properties: type.properties.map((one) => one.id === id ? { ...one, ...change } : one) });
  const relation = (id: string, change: Partial<Relation>) => put({ relations: type.relations.map((one) => one.id === id ? { ...one, ...change } : one) });
  const own = useId(), wrong = (id: string) => { const one = faults.get(id); return one && (tried || one !== "missing") ? one : null; };
  const fault = (id: string) => { const one = wrong(id); return one && <p id={own + id} className="basis-full text-caption text-danger">{t(`faults.${one}`)}</p>; };
  /** For the field with the name, so that it is told where the fault is. */
  const marks = (id: string) => wrong(id) ? { "aria-invalid": true, "aria-describedby": own + id } : {};
  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5"><Field label={t("typeName")} note={t("typeNameNote")}>{(id) => <Input id={id} value={type.name} spellCheck={false} {...marks(type.id)} onChange={(event) => put({ name: event.target.value.trim() })} />}</Field>{fault(type.id)}</div>
      <Field label={t("typeNote")} note={t("typeNoteNote")}>{(id) => <Textarea id={id} rows={2} value={type.note} onChange={(event) => put({ note: event.target.value })} />}</Field>
      <section aria-label={t("properties")} className="grid gap-2">
        <h4 className="text-control font-semibold">{t("properties")}</h4>
        <p className="text-caption text-muted">{t("nameAlways")}</p>
        {type.properties.map((one) => (
          <div key={one.id} className="flex flex-wrap items-center gap-2">
            <Input aria-label={t("propertyLabel")} placeholder={t("propertyName")} className="min-w-0 flex-1 basis-32" value={one.name} spellCheck={false} {...marks(one.id)} onChange={(event) => property(one.id, { name: event.target.value.trim() })} />
            <Select aria-label={t("kindOf", { name: one.name || t("unnamedProperty") })} value={one.kind} onChange={(kind) => property(one.id, { kind })} options={KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))} />
            <Button variant="ghost" size="icon" aria-label={t("removeNamed", { name: one.name || t("unnamedProperty") })} onClick={() => put({ properties: type.properties.filter(({ id }) => id !== one.id) })}><X aria-hidden className="size-4" /></Button>
            {one.kind === "oneOf" && <ValuesInput values={one.values} label={t("valuesOf", { name: one.name || t("unnamedProperty") })} hint={t("values")} onChange={(values) => property(one.id, { values })} />}
            {fault(one.id)}
          </div>
        ))}
        <Button className="justify-self-start" onClick={() => put({ properties: [...type.properties, { id: freshId(), name: "", kind: "text", values: [] }] })}><Plus aria-hidden className="size-4" />{t("addProperty")}</Button>
      </section>
      <section aria-label={t("relations")} className="grid gap-2">
        <h4 className="text-control font-semibold">{t("relations")}</h4>
        {type.relations.map((one) => (
          <div key={one.id} className="flex flex-wrap items-center gap-2">
            <Input aria-label={t("relationLabel")} placeholder={t("relationName")} className="min-w-0 flex-1 basis-32" value={one.name} spellCheck={false} {...marks(one.id)} onChange={(event) => relation(one.id, { name: event.target.value.trim() })} />
            <Select aria-label={t("countOf", { name: one.name || t("unnamedRelation") })} value={one.many ? "many" : "one"} onChange={(count) => relation(one.id, { many: count === "many" })} options={[{ value: "one", label: t("toOne") }, { value: "many", label: t("toMany") }]} />
            <Select aria-label={t("targetOf", { name: one.name || t("unnamedRelation") })} value={one.to} onChange={(to) => relation(one.id, { to })} options={types.map(({ id, name }) => ({ value: id, label: name || t("unnamed") }))} />
            <Button variant="ghost" size="icon" aria-label={t("removeNamed", { name: one.name || t("unnamedRelation") })} onClick={() => put({ relations: type.relations.filter(({ id }) => id !== one.id) })}><X aria-hidden className="size-4" /></Button>
            {fault(one.id)}
          </div>
        ))}
        <Button className="justify-self-start" onClick={() => put({ relations: [...type.relations, { id: freshId(), name: "", to: types.find(({ id }) => id !== type.id)?.id ?? type.id, many: false }] })}><Plus aria-hidden className="size-4" />{t("addRelation")}</Button>
      </section>
    </div>
  );
}

/** Keeps the text as it is typed, and gives on the values between the commas. */
function ValuesInput({ values, label, hint, onChange }: { values: string[]; label: string; hint: string; onChange: (values: string[]) => void }) {
  const [text, setText] = useState(values.join(", "));
  return <Input aria-label={label} placeholder={hint} className="basis-full" value={text} onChange={(event) => { setText(event.target.value); onChange(event.target.value.split(",").map((one) => one.trim()).filter(Boolean)); }} />;
}

/** Without the type, and without the relations that lead to it. */
export const withoutType = (types: EntityType[], id: string) => types.filter((one) => one.id !== id).map((one) => ({ ...one, relations: one.relations.filter(({ to }) => to !== id) }));
