import { Button, cn } from "@cognee-ui/core";
import { Route } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { GraphPicture } from "./GraphPicture";
import { FindThing, ThingPanel, useThing, type GraphLayoutProps } from "./parts";
import { MOST_SHOWN } from "./types";
import { AskWhereTo, useWays, WayPanel, withWay } from "./way";

/** The picture of the whole, and beside it the list, what is open, or the way from it to another one. */
export function WholeGraph(props: GraphLayoutProps) {
  const t = useTranslations("graph"), { server, datasetIds, view, types, open, onOpen, to, shine = null, above, aside, asideFirst, lead, below } = props;
  const [asks, setAsks] = useState(false), [which, setWhich] = useState(0), asked = useWays(server, datasetIds, open, to);
  useEffect(() => { setAsks(false); setWhich(0); }, [open, to]);
  const way = to && asked.answer?.ok ? asked.answer.value[which] : undefined, asking = open !== null && asks;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid gap-2 lg:sticky lg:top-20">
        <GraphPicture view={way ? withWay(view, way) : view} types={types} open={open} onOpen={onOpen} way={way?.map(({ thing }) => thing.id)} shine={open ? null : shine} className={cn(open || aside ? "h-56" : "h-80", below ? "sm:h-[48dvh] lg:h-[54dvh]" : "sm:h-[60dvh] lg:h-[68dvh]")} />
        {below}
        {datasetIds.length > 1 && <p className="flex items-center gap-2 text-caption text-muted"><span aria-hidden className="size-3 shrink-0 rounded-full border-2 border-foreground" />{t(view.codeCount > 0 ? "several.ringCode" : "several.ring")}</p>}
        {view.things.length >= MOST_SHOWN && <p className="text-caption text-muted">{t("mostOnly", { most: MOST_SHOWN })}</p>}
      </div>
      <div className={cn("grid min-w-0 content-start gap-5", !open && asideFirst && "max-lg:order-first")}>
      {above}
      {!open ? aside ?? <>{lead}<FindThing {...props} /></>
        : asking ? <AskWhereTo {...props} open={open} onTo={(id) => { setAsks(false); props.onTo(id); }} onBack={() => setAsks(false)} />
        : to ? <WayPanel types={types} asked={asked} which={which} onWhich={setWhich} onOpen={onOpen} onBack={() => onOpen(open)} onOther={() => setAsks(true)} />
        : <Open key={open} {...props} open={open} onAsk={() => setAsks(true)} />}
      </div>
    </div>
  );
}

function Open({ server, datasetIds, open, view, types, onOpen, back, onAsk }: GraphLayoutProps & { open: string; onAsk: () => void }) {
  const t = useTranslations("graph");
  return <ThingPanel asked={useThing(server, datasetIds, open)} several={datasetIds.length > 1} types={types} back={back} outside={!view.things.some(({ id }) => id === open)} onOpen={onOpen}
    action={<Button onClick={onAsk}><Route aria-hidden className="size-4" />{t("path.from")}</Button>} />;
}
