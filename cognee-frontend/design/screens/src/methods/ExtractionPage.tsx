import { Button, Checkbox, Loading, Notice, Select } from "@cognee-ui/core";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { MethodTrouble, useAsk } from "./parts";
import { USUAL, type Extraction, type ExtractionServer } from "./types";

type Count = "chunkSize" | "chunksPerBatch" | "results";
const CHOICES: Record<Count, number[]> = { chunkSize: [128, 256, 512, 1024, 2048, 4096, 8192], chunksPerBatch: [1, 5, 10, 20, 50, 100, 5000], results: [5, 10, 20, 30, 50, 100, 200] };

export function ExtractionPage({ server }: { server: ExtractionServer }) {
  const t = useTranslations("extraction"), { Link } = useApp(), { answer, retry } = useAnswer(() => server.read(), "extraction");
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <Link href="/settings" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("toSettings")}</Link>
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 text-control text-muted">{t("note")}</p></div>
      {!answer ? <Loading>{t("loading")}</Loading> : answer.ok ? <Form {...answer.value} server={server} /> : <MethodTrouble problem={answer.problem} retry={retry} />}
    </div>
  );
}

function Form({ values, mayAdd, server }: { values: Extraction; mayAdd: boolean; server: ExtractionServer }) {
  const t = useTranslations("extraction"), { busy, problem, run } = useAsk();
  const [saved, setSaved] = useState(values), [now, setNow] = useState(values), [done, setDone] = useState(false);
  const same = (a: Extraction, b: Extraction) => (Object.keys(USUAL) as (keyof Extraction)[]).every((key) => a[key] === b[key]);
  const put = (change: Partial<Extraction>) => { setNow({ ...now, ...change }); setDone(false); };
  // Somebody who adds nothing keeps what they have of the first part.
  const usual = mayAdd ? USUAL : { ...now, results: USUAL.results, references: USUAL.references };
  const count = (key: Count) => {
    const choices = CHOICES[key].includes(now[key]) ? CHOICES[key] : [...CHOICES[key], now[key]].sort((a, b) => a - b);
    return <div className="flex flex-wrap items-center gap-x-6 gap-y-2"><div className="min-w-0 flex-1 basis-60"><p className="text-control font-semibold">{t(key)}</p><p className="text-caption text-muted">{t(`${key}Note`)}</p></div><Select aria-label={t(key)} value={String(now[key])} onChange={(value) => put({ [key]: Number(value) })} options={choices.map((one) => ({ value: String(one), label: t("usualMark", { count: one, usual: String(one === USUAL[key]) }) }))} /></div>;
  };
  return (
    <>
      <MethodTrouble problem={problem} />
      {done && <Notice tone="success">{t("saved")}</Notice>}
      {mayAdd && <section aria-label={t("adding")} className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:p-5"><div><h2 className="text-heading">{t("adding")}</h2><p className="text-control text-muted">{t("addingNote")}</p></div>{count("chunkSize")}{count("chunksPerBatch")}</section>}
      <section aria-label={t("searching")} className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:p-5">
        <h2 className="text-heading">{t("searching")}</h2>
        {count("results")}
        <label className="flex min-h-11 items-start gap-3"><Checkbox className="mt-0.5" checked={now.references} onCheckedChange={(on) => put({ references: on === true })} /><span><span className="block text-control font-semibold">{t("references")}</span><span className="block text-caption text-muted">{t("referencesNote")}</span></span></label>
      </section>
      <div className="flex flex-wrap gap-2"><Button variant="primary" busy={busy} disabled={same(now, saved)} onClick={() => void run(() => server.save(now), (next) => { setSaved(next); setNow(next); setDone(true); })}>{t("save")}</Button><Button disabled={same(now, usual)} onClick={() => put(usual)}>{t("toUsual")}</Button></div>
    </>
  );
}
