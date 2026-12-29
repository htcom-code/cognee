import { Button, cn, Notice, Textarea } from "@cognee-ui/core";
import { SendHorizontal } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useTranslations } from "use-intl";
import type { Dataset } from "../datasets/types";
import { useApp } from "../shell/context";
import { Segments } from "../shell/Segments";
import { SEARCH_WAYS, type SearchWay } from "./types";

/** The next question. It stays at the lower edge while the answers above it are read. */
export function AskForm({ field, begun, below, text, onText, way, onWay, busy, empty, choice, onAsk }: { field: RefObject<HTMLTextAreaElement | null>; begun: boolean; /** Does not lie over what is above it. */ below?: boolean; text: string; onText: (text: string) => void; way: SearchWay; onWay: (way: SearchWay) => void; busy: boolean; /** The dataset when there is nothing in it yet. */ empty: Dataset | null; choice: ReactNode; onAsk: () => void }) {
  const t = useTranslations("search"), { Link } = useApp(), ready = !busy && text.trim() !== "" && empty === null;
  return (
    <form className={cn("grid gap-3 rounded-card border border-line bg-surface p-3 sm:p-4", begun && !below && "sticky bottom-3 z-10")} onSubmit={(event) => { event.preventDefault(); if (ready) onAsk(); }}>
      {empty !== null && <Notice tone="info" action={empty.level !== "view" && <Link href={`/datasets/${empty.id}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{t("addDocuments")}</Link>}>{t("emptyDataset")}</Notice>}
      <Textarea ref={field} aria-label={t(begun ? "next" : "question")} placeholder={t(begun ? "nextHint" : "questionHint")} rows={begun ? 1 : 3} value={text} className={cn("field-sizing-content max-h-60", begun ? "min-h-11" : "min-h-24")} onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => { if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return; event.preventDefault(); if (ready) onAsk(); }} />
      <div className="flex flex-wrap items-center gap-2">
        {choice}
        <Segments label={t("way")} value={way} onChange={onWay} options={SEARCH_WAYS.map((one) => ({ value: one, label: t(`ways.${one}`) }))} />
        <Button type="submit" variant="primary" disabled={!ready} className="ml-auto"><SendHorizontal aria-hidden className="size-4" />{t("ask")}</Button>
      </div>
      {!begun && <p className="text-caption text-muted">{t(`wayNotes.${way}`)}</p>}
    </form>
  );
}
