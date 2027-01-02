import { cn, Notice, SearchInput } from "@cognee-ui/core";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { TypeDot } from "../GraphPicture";
import { ThingLine, typesToOffer, useTypeName, type GraphLayoutProps } from "../parts";
import type { GraphView } from "../types";
import { thingAt, type Graph } from "./data";
import type { Lights } from "./lights";
import type { Stage } from "./stage";

export type Types = GraphView["types"];
export interface InsideProps {
  layout: GraphLayoutProps;
  stage: Stage;
  types: Types;
  /** The open thing by its place, when the graph has it. */
  open: number | null;
  /** The things on the way that is shown, in turn. */
  way: number[] | undefined;
  /** What lights up while nothing is open. */
  lights: Lights | null;
  /** Opens a thing that was pressed in the picture, so nothing has to fly there. */
  onPressed: (one: number | null) => void;
  /** The browser cannot draw. */
  blind: boolean;
  onBlind: () => void;
  /** What is told about the open thing, or null when none is open. */
  told: (action?: ReactNode) => ReactNode;
}

const HIGH = "h-[46dvh] min-h-72 lg:h-[calc(100dvh-15.5rem)] lg:min-h-96";
/** The picture and beside it, or below it on a phone, the way to the same things without it. */
export function Beside({ picture, blind, layout: { open: shown, datasetIds, view, above, aside, asideFirst, lead, below }, children }: { picture: ReactNode; blind: boolean; layout: GraphLayoutProps; children: ReactNode }) {
  const t = useTranslations("graph.whole"), g = useTranslations("graph"), open = shown !== null, several = datasetIds.length > 1;
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-5", blind ? "max-w-3xl" : "lg:grid-cols-[minmax(0,1fr)_22rem]")}>
      {blind ? <Notice tone="warning">{t("blind")}</Notice> : <div className="grid gap-2 lg:sticky lg:top-20"><div className={cn("relative grid", below ? "h-[46dvh] min-h-72 lg:h-[calc(100dvh-27rem)] lg:min-h-80" : HIGH, (open || aside) && "max-lg:h-64 max-lg:min-h-64")}>{picture}</div>{below}{several && <p className="flex items-center gap-2 text-caption text-muted"><span aria-hidden className="size-3 shrink-0 rounded-full border-2 border-foreground" />{g(view.codeCount > 0 ? "several.ringCode" : "several.ring")}</p>}</div>}
      <div className={cn("grid min-w-0 content-start gap-4", !open && asideFirst && "max-lg:order-first", !blind && "lg:h-[calc(100dvh-15.5rem)] lg:min-h-96 lg:overflow-y-auto lg:p-1")}>{above}{!open && !aside && lead}{children}{blind && below}</div>
    </div>
  );
}

const MOST_FOUND = 20;
/** Looks at once in all names, which are here already. */
export function Find({ graph, types, onOpen, children }: { graph: Graph; types: Types; onOpen: (id: string) => void; /** What stands here as long as nobody looks for something. */ children: ReactNode }) {
  const t = useTranslations("graph"), w = useTranslations("graph.whole"), [word, setWord] = useState(""), wanted = word.trim().toLowerCase();
  const found = useMemo(() => { const all: number[] = []; let count = 0; if (wanted) for (const one of graph.order) if (graph.names[one].toLowerCase().includes(wanted)) { count++; if (all.length < MOST_FOUND) all.push(one); } return { all, count }; }, [graph, wanted]);
  return (
    <>
      <SearchInput aria-label={t("find")} placeholder={t("find")} value={word} onChange={(event) => setWord(event.target.value)} />
      {!wanted ? children : <section aria-label={t("foundTitle")} className="grid gap-2"><h2 className="text-control font-semibold">{t("foundTitle")} <span className="font-normal text-muted">{found.count.toLocaleString()}</span></h2>
        {found.count === 0 ? <p role="status" className="text-control text-muted">{t("nothingFound", { word })}</p> : <ThingList graph={graph} types={types} all={found.all} onOpen={onOpen} />}
        {found.count > MOST_FOUND && <p className="text-caption text-muted">{w("firstFound", { count: MOST_FOUND })}</p>}</section>}
    </>
  );
}

export const ThingList = ({ graph, types, all, onOpen }: { graph: Graph; types: Types; all: ArrayLike<number>; onOpen: (id: string) => void }) => <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{Array.from(all, (one) => <ThingLine key={one} thing={thingAt(graph, one)} types={types} onOpen={onOpen} />)}</ul>;

/** `on` and `onType` take the place of a type in `types`. */
export function TypeButtons({ types, code = false, on, onType }: { types: Types; /** Only code is shown. */ code?: boolean; on: (at: number) => boolean; onType: (at: number) => void }) {
  const t = useTranslations("graph"), nameOf = useTypeName();
  return <div role="group" aria-label={t("types")} className="flex flex-wrap gap-1.5">{typesToOffer(types, code, 9).map((one) => { const { name, count, code: kind } = one, at = types.indexOf(one); return <button key={at} type="button" aria-pressed={on(at)} onClick={() => onType(at)} className={cn("inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-control border px-2.5 text-control xl:min-h-8", on(at) ? "border-primary bg-selected text-on-selected" : "border-line bg-surface hover:bg-sunken")}><TypeDot types={types} type={name} code={kind} />{nameOf(name, kind)}<span className={on(at) ? undefined : "text-muted"}>{count.toLocaleString()}</span></button>; })}</div>;
}
