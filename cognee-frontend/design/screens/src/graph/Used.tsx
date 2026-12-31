import { Button } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { TypeDot } from "./GraphPicture";
import { shortName } from "./look";
import type { GraphView, Thing } from "./types";

const FIRST = 12;
/** What an answer was made from. `ids` that are not among the things in the picture are only counted. */
export function UsedThings({ ids, view, onOpen }: { ids: string[]; view: GraphView; onOpen: (id: string) => void }) {
  const t = useTranslations("graph.used"), [all, setAll] = useState(false), known = ids.flatMap<Thing>((id) => view.things.find((one) => one.id === id) ?? []), outside = ids.length - known.length;
  return (
    <section aria-label={t("title", { count: ids.length })} className="grid gap-2">
      <h3 className="text-control font-semibold">{t("title", { count: ids.length })}</h3>
      {known.length > 0 && <ul className="flex flex-wrap gap-2">{(all ? known : known.slice(0, FIRST)).map(({ id, name, type, code }) => <li key={id} className="min-w-0"><button type="button" onClick={() => onOpen(id)} className="inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center gap-2 rounded-control border border-line bg-surface px-3 text-left text-control hover:bg-sunken xl:min-h-8"><TypeDot types={view.types} type={type} code={code?.kind} /><span className={code ? "min-w-0 break-words font-code" : "min-w-0 break-words"}>{shortName({ name, type, code })}</span></button></li>)}
        {!all && known.length > FIRST && <li><Button onClick={() => setAll(true)}>{t("all")}</Button></li>}</ul>}
      {outside > 0 && <p className="text-caption text-muted">{t("outside", { count: outside })}</p>}
    </section>
  );
}
