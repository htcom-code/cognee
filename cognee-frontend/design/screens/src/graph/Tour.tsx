import { Button, Loading } from "@cognee-ui/core";
import { FileCode, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { shortName } from "./look";
import { useThing } from "./parts";
import type { Shine } from "./shine";
import type { GraphServer, GraphView, ThingDetails } from "./types";

interface Stop { id: "all" | "most" | "link" | "type" | "documents"; shine: Shine }
const STILL: Shine = { open: null, bright: null, lines: "none", goes: false };

/** The connection to the most connected of its neighbours that is in the picture, in the direction in which it is read. */
function linkOf(details: ThingDetails | null, { things }: GraphView) {
  const best = details?.connections.filter(({ thing }) => thing.id !== details.thing.id && things.some(({ id }) => id === thing.id)).sort((a, b) => b.thing.links - a.thing.links)[0];
  return best && details ? { label: best.label, from: best.outward ? details.thing : best.thing, to: best.outward ? best.thing : details.thing } : null;
}
/** The first is what the documents tell most about. Code begins only where there is nothing else. */
const topOf = ({ things }: GraphView) => things.find(({ code }) => !code) ?? things[0] ?? null;
const commonOf = ({ types }: GraphView) => types.find(({ code }) => !code) ?? null;

/** Only what this graph has. What is missing in it gets no stop. */
function stopsOf(view: GraphView, details: ThingDetails | null): Stop[] {
  const top = topOf(view), stops: Stop[] = [{ id: "all", shine: STILL }], near: Shine | null = top && { open: top.id, bright: "near", lines: "open", goes: true };
  if (!near || !top.links) return stops;
  stops.push({ id: "most", shine: near });
  const link = linkOf(details, view), type = commonOf(view);
  if (link) stops.push({ id: "link", shine: { open: top.id, bright: [link.from.id, link.to.id], lines: { from: link.from.id, to: link.to.id }, goes: true, arrows: true } });
  if (type && view.types.length > 1) stops.push({ id: "type", shine: { ...STILL, bright: { type: type.name } } });
  if (details?.documents.length) stops.push({ id: "documents", shine: near });
  return stops;
}

export function useTour(server: GraphServer, datasetIds: string[], view: GraphView | null) {
  const [at, setAt] = useState<number | null>(null), top = view && topOf(view), { answer } = useThing(server, datasetIds, at === null ? null : top?.id ?? null);
  const details = answer?.ok ? answer.value : null, stops = view ? stopsOf(view, details) : [], on = at !== null;
  // How many stops there are is known only with what the first one is connected with.
  const waits = on && !answer && !!top, stop = on && !waits ? stops[Math.min(at, stops.length - 1)] ?? null : null;
  return { on, waits, at: Math.min(at ?? 0, stops.length - 1), stop, stops, details, top, start: () => setAt(0), end: () => setAt(null), back: () => setAt((now) => Math.max(0, (now ?? 0) - 1)), next: () => setAt((now) => (now ?? 0) + 1) };
}

/** The person goes from stop to stop at their own pace, with the values of this graph. */
export function TourPanel({ tour, view, whole, onOpen, onEnd }: { tour: ReturnType<typeof useTour>; view: GraphView; /** All things are in the picture, not only the most connected. */ whole: boolean; onOpen: (id: string) => void; onEnd: () => void }) {
  const t = useTranslations("graph.tour"), g = useTranslations("graph"), { Link } = useApp(), { at, stop, stops, details, top, waits } = tour, title = useRef<HTMLHeadingElement>(null), last = at === stops.length - 1, SourceIcon = top?.code ? FileCode : FileText;
  // Whoever begins it from above the picture goes on reading here.
  useEffect(() => { if (!waits) title.current?.focus({ preventScroll: true }); }, [waits]);
  const id = stop?.id ?? "all", type = commonOf(view), link = id === "link" ? linkOf(details, view) : null, name = top ? shortName(top) : "", noted = id === "all" && (whole || view.things.length >= view.thingCount) ? "allShown" : (id === "link" || id === "documents") && top?.code ? `${id}InCode` as const : id, titled = noted === "documentsInCode" ? noted : id;
  return (
    <section aria-label={t("title")} className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-4 pb-0 sm:p-5 sm:pb-0">
      {waits ? <Loading>{g("loading")}</Loading> : (
        <>
          <p className="text-caption text-muted">{t("step", { at: at + 1, count: stops.length })}</p>
          <div aria-live="polite" className="grid min-w-0 gap-1.5">
            <h2 ref={title} tabIndex={-1} className="break-words text-heading outline-none">{t(`titles.${titled}`, { name, type: type?.name ?? "" })}</h2>
            <p className="max-w-prose break-words text-body">{t(`notes.${noted}`, { name, things: view.thingCount, links: id === "all" ? view.linkCount : top?.links ?? 0, shown: view.things.length, count: type?.count ?? 0 })}</p>
            {link && <p className="break-words text-control font-semibold">{t("reads", { from: shortName(link.from), label: link.label, to: shortName(link.to) })}</p>}
            {id === "documents" && <ul>{details!.documents.map(({ id: document, name: called, dataset }) => <li key={`${dataset.id} ${document}`}><Link href={`/datasets/${dataset.id}/documents/${document}`} className="flex min-h-11 scroll-mb-24 items-center gap-2 text-control underline underline-offset-4 xl:min-h-8"><SourceIcon aria-hidden className="size-4 shrink-0 text-muted" /><span className="min-w-0 break-words">{called}</span></Link></li>)}</ul>}
          </div>
        </>
      )}
      {/* In reach however many documents there are. A little below the edge, because beside the large pictures the column has a margin of its own in which the list would show. */}
      <div className="sticky -bottom-1 -mx-4 flex flex-wrap gap-2 rounded-b-card border-t border-line bg-surface px-4 pb-4 pt-3 sm:-mx-5 sm:px-5">
        <Button disabled={waits || at === 0} onClick={tour.back}>{t("back")}</Button>
        <Button variant="primary" disabled={waits} onClick={() => { if (!last) tour.next(); else if (top) onOpen(top.id); else onEnd(); }}>{t(last ? "openIt" : "next")}</Button>
        <Button variant="ghost" onClick={onEnd}>{t("end")}</Button>
      </div>
    </section>
  );
}
