import { Badge, Button, Checkbox, ChoiceCards, Notice, SearchInput, Select } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useDay } from "./parts";
import type { DataSource, SourcePart, SourceParts, SourceProblem, Sources, SourcesServer } from "./types";

const DAYS = ["30", "90", "365"] as const;

/** Everything of the account or some parts of it. A part that is chosen brings all that is in it. */
export function ChooseParts({ server, source, saved, onSaved }: { server: SourcesServer; source: DataSource; saved: SourceParts; onSaved: (all: Sources) => void }) {
  const t = useTranslations("sources"), day = useDay(), { parts, allowsAll, since } = saved;
  const [chosen, setChosen] = useState<string[] | null>(saved.chosen), [days, setDays] = useState<string>("stays"), [find, setFind] = useState("");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  const same = days === "stays" && (chosen === null || saved.chosen === null ? chosen === saved.chosen : chosen.length === saved.chosen.length && chosen.every((one) => saved.chosen!.includes(one)));
  const left = saved.chosen === null ? chosen !== null : chosen !== null && saved.chosen.some((one) => !chosen.includes(one));
  const press = (id: string, on: boolean) => setChosen((before) => on ? [...(before ?? []), id] : (before ?? []).filter((one) => one !== id));
  const found = parts.filter(({ name }) => name.toLowerCase().includes(find.trim().toLowerCase()));
  async function save() {
    setBusy(true); setProblem(null);
    const answer = await server.choose(source.id, { chosen, ...(days === "stays" ? {} : { days: days === "all" ? null : Number(days) }) });
    setBusy(false);
    if (answer.ok) onSaved(answer.value); else setProblem(answer.problem);
  }
  return (
    <div className="grid gap-4">
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {allowsAll && <ChoiceCards aria-label={t("choose")} value={chosen === null ? "all" : "some"} onChange={(value) => setChosen(value === "all" ? null : saved.chosen ?? [])} options={[{ value: "all", label: t("all"), note: t("allNote") }, { value: "some", label: t("some"), note: t("someNote") }]} />}
      {chosen !== null && (parts.length === 0 ? <p className="text-control text-muted">{t("noParts")}</p> : (
        <div className="grid gap-2">
          {parts.length > 8 && <SearchInput aria-label={t("findPart")} placeholder={t("findPart")} value={find} onChange={(event) => setFind(event.target.value)} />}
          <PartList parts={found} chosen={chosen} press={press} server={server} sourceId={source.id} />
          {found.length === 0 && <p role="status" className="text-control text-muted">{t("noneFound", { find })}</p>}
        </div>
      ))}
      {since !== undefined && <div className="flex flex-wrap items-center gap-3"><p className="text-control font-semibold">{t("since")}</p><Select aria-label={t("since")} value={days} onChange={setDays} options={[{ value: "stays", label: since ? t("sinceDay", { day: day(since) }) : t("sinceAll") }, ...(since ? [{ value: "all", label: t("sinceAll") }] : []), ...DAYS.map((one) => ({ value: one, label: t("sinceDays", { count: Number(one) }) }))]} /></div>}
      {!same && (left || days !== "stays") && <p className="text-control text-muted">{t("leftOut")}</p>}
      <Button className="justify-self-start" variant="primary" busy={busy} disabled={same} onClick={() => void save()}>{t("save")}</Button>
    </div>
  );
}

interface ListProps { parts: SourcePart[]; chosen: string[]; press: (id: string, on: boolean) => void; server: SourcesServer; sourceId: string; /** The part around these is chosen, and these with it. */ within?: boolean }
function PartList({ parts, ...rest }: ListProps) {
  return <ul className="grid">{parts.map((one) => <Part key={one.id} part={one} {...rest} />)}</ul>;
}

function Part({ part, chosen, press, server, sourceId, within }: Omit<ListProps, "parts"> & { part: SourcePart }) {
  const t = useTranslations("sources"), [inside, setInside] = useState<SourcePart[] | null>(null), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  const on = within || chosen.includes(part.id);
  async function look() {
    if (open || inside) return setOpen(!open);
    setBusy(true); setProblem(null);
    const answer = await server.parts(sourceId, part.id);
    setBusy(false);
    if (answer.ok) { setInside(answer.value?.parts ?? []); setOpen(true); } else setProblem(answer.problem);
  }
  return (
    <li>
      <div className="flex items-center gap-2">
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-control"><Checkbox checked={on} disabled={within} onCheckedChange={(value) => press(part.id, value === true)} /><span className="min-w-0 break-words">{part.name}{part.note && <span className="block text-caption text-muted">{part.note}</span>}</span>{part.gone && <Badge tone="warning">{t("partGone")}</Badge>}</label>
        {part.opens && <Button variant="ghost" busy={busy} aria-expanded={open} aria-label={t(open ? "closePart" : "openPart", { name: part.name })} onClick={() => void look()}>{t(open ? "fold" : "unfold")}</Button>}
      </div>
      {problem && <p role="alert" className="text-control text-danger">{t(`problems.${problem}`)}</p>}
      {open && inside && <div className="ml-2 border-l border-line pl-5">{inside.length === 0 ? <p className="py-2 text-control text-muted">{t("nothingInside")}</p> : <PartList parts={inside} chosen={chosen} press={press} server={server} sourceId={sourceId} within={on} />}</div>}
    </li>
  );
}
