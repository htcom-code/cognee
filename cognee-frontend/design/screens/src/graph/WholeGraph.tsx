import { cn } from "@cognee-ui/core";
import { GraphPicture } from "./GraphPicture";
import { FindThing, ThingPanel, useThing, type GraphLayoutProps } from "./parts";
import { useTranslations } from "use-intl";
import { MOST_SHOWN } from "./types";

/** The picture of the whole, and beside it the list or what is open. */
export function WholeGraph(props: GraphLayoutProps) {
  const t = useTranslations("graph"), { view, types, open, onOpen } = props;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid gap-2 lg:sticky lg:top-20">
        <GraphPicture view={view} types={types} open={open} onOpen={onOpen} className={cn(open ? "h-56" : "h-80", "sm:h-[60dvh] lg:h-[68dvh]")} />
        {view.things.length >= MOST_SHOWN && <p className="text-caption text-muted">{t("mostOnly", { most: MOST_SHOWN })}</p>}
      </div>
      {open ? <Open key={open} {...props} open={open} /> : <FindThing {...props} />}
    </div>
  );
}

function Open({ server, datasetId, open, view, types, onOpen }: GraphLayoutProps & { open: string }) {
  return <ThingPanel asked={useThing(server, datasetId, open)} datasetId={datasetId} types={types} outside={!view.things.some(({ id }) => id === open)} onOpen={onOpen} />;
}
