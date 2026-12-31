import { Button } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { TypeDot } from "./GraphPicture";
import { CODE_KINDS, type GraphView } from "./types";

/** How much code is in the graph, what its shapes mean, and the way to leave only that. */
export function CodeCard({ view, only, onOnly }: { view: GraphView; only: boolean; /** Left out where nothing can be taken away. */ onOnly?: (only: boolean) => void }) {
  const t = useTranslations("graph.code"), kinds = CODE_KINDS.filter((kind) => view.types.some(({ code }) => code === kind));
  return (
    <section aria-label={t("title")} className="grid gap-3 rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><p className="min-w-0 flex-1 basis-40 text-control"><span className="font-semibold">{t("count", { count: view.codeCount })}</span><span className="block text-caption text-muted">{t("hollow")}</span></p>
        {onOnly && view.codeCount < view.thingCount && <Button aria-pressed={only} variant={only ? "primary" : undefined} onClick={() => onOnly(!only)}>{t("only")}</Button>}</div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">{kinds.map((kind) => <li key={kind} className="flex items-center gap-2 text-caption"><TypeDot types={[]} type={kind} code={kind} />{t(`kinds.${kind}`)}</li>)}</ul>
    </section>
  );
}
