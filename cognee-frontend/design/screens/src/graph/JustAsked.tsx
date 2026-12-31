import { Button } from "@cognee-ui/core";
import { MessageCircleQuestion, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import type { AskedNow, GraphServer } from "./types";

const EVERY = 5_000, JUST = 60_000;

/**
 * What the person, or a tool of theirs, was answered from this dataset while the page is in sight. Null for no dataset.
 * `quiet`: nothing is asked while an answer is on its way to this page, so that it does not come from here first. `own` are the answers this page got itself.
 */
export function useJustAsked(server: GraphServer, datasetId: string | null, { quiet, own }: { quiet: boolean; own: ReadonlySet<string> }) {
  const [come, setCome] = useState<AskedNow | null>(null), latest = useRef({ server, quiet, own });
  latest.current = { server, quiet, own };
  useEffect(() => {
    if (datasetId === null) return;
    let since: string | null = null, here = true, busy = false;
    const look = async () => {
      if (busy || latest.current.quiet || document.visibilityState !== "visible") return;
      busy = true;
      const answer = await latest.current.server.asked(datasetId, since);
      busy = false;
      if (!here) return;
      // It is not theirs to look at any more. The page says so when it is asked for next.
      if (!answer.ok) { if (answer.problem === "gone" || answer.problem === "notAllowed") clearInterval(timer); return; }
      since = answer.value.now;
      const last = answer.value.questions.filter(({ id, thingIds }) => thingIds.length > 0 && !latest.current.own.has(id)).at(-1);
      if (last) setCome(last);
    };
    const timer = setInterval(() => void look(), EVERY), seen = () => void look();
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => { here = false; clearInterval(timer); document.removeEventListener("visibilitychange", seen); };
  }, [datasetId]);
  return { come, forget: useCallback(() => setCome(null), []) };
}

/** Says that a question was answered from this graph. When something else is looked at the picture stays as it is until the person wants to see it. */
export function JustAsked({ come, shown, onShow, onClose }: { come: AskedNow; /** The picture shows it now. */ shown: boolean; /** Shows it, or lets the dots go once more. */ onShow: () => void; onClose: () => void }) {
  const t = useTranslations("graph.asked"), { Link } = useApp(), ago = useAgo(), title = t(Date.now() - new Date(come.at).getTime() < JUST ? "just" : "before");
  return (
    <section aria-label={title} className="flex flex-wrap items-start gap-3 rounded-card border border-line bg-surface p-4">
      <MessageCircleQuestion aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
      <div role="status" className="min-w-0 flex-1 basis-60"><h2 className="text-control font-semibold">{title} <span className="font-normal text-muted">{ago(come.at)}</span></h2><p className="line-clamp-3 break-words text-body">{come.question}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        {shown ? <Button onClick={onShow}><RotateCcw aria-hidden className="size-4" />{t("again")}</Button> : <Button variant="primary" onClick={onShow}>{t("show")}</Button>}
        {come.talkId !== null && <Link href={`/search/${encodeURIComponent(come.talkId)}`} className="inline-flex min-h-11 items-center px-1 text-control font-semibold underline underline-offset-4 xl:min-h-9">{t("read")}</Link>}
        <Button variant="ghost" size="icon" aria-label={t("close")} onClick={onClose}><X aria-hidden className="size-4" /></Button>
      </div>
    </section>
  );
}
