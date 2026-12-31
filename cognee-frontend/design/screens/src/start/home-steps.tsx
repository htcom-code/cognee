import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import type { Step } from "./Steps";
import type { Home } from "./types";

/** The three steps of a member, and the one it stands at. Null when all are done. `again`: also the others lead somewhere. */
export function useHomeSteps(home: Home | null, again?: { onGo: () => void }): { now: Step["id"] | null; steps: Step[] } {
  const t = useTranslations("start"), { Link } = useApp();
  if (!home) return { now: null, steps: [] };
  const reads = home.level === "read", has = home.datasets.length > 0;
  const now = !has ? "data" : !home.hasAsked ? "ask" : !home.hasConnected ? "tool" : null;
  const step = (id: string, done: boolean, title: string, note: string | undefined, href: string, label: string): Step => ({
    id, title, note, is: done ? "done" : now === id ? "now" : "next",
    body: (again || now === id) && <Link href={href} onClick={again?.onGo} className={linkButton(now === id)}>{label}</Link>,
  });
  return { now, steps: [
    step("data", has, t(has ? "steps.datasetDone" : reads ? "next.request" : "next.create"), has && !again ? undefined : t(reads ? "next.requestNote" : "next.createNote"), "/datasets", t(has ? "again.toDatasets" : reads ? "next.requestDo" : "next.createDo")),
    step("ask", home.hasAsked, t("next.search"), t("next.searchNote"), "/search", t("next.searchDo")),
    step("tool", home.hasConnected, t("next.connect"), t("next.connectNote"), "/connections", t("next.connectDo")),
  ] };
}
