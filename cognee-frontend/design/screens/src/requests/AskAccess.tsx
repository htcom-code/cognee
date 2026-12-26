import { Button, cn, Loading, Notice } from "@cognee-ui/core";
import { Check } from "lucide-react";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { AccessFailed, AskForm, Deciders, OwnRequestLine, useAskNames, useOwnAccess } from "./parts";
import type { RequestsServer, Wanted } from "./types";

const KINDS = [
  { kind: "level", title: "askLevel", note: "askLevelNote", ask: "ask" },
  { kind: "dataset", title: "askDataset", note: "askDatasetNote", ask: "askDatasetDo" },
] as const;

/** For somebody who only reads: what works now beside what can be asked for. Asking opens in its row, and the answer comes there. */
export function AskAccess({ server, teamId, count }: { server: RequestsServer; teamId: string; /** How many datasets the person can read. */ count: number }) {
  const t = useTranslations("requests");
  const { Link } = useApp();
  const own = useOwnAccess(server, teamId);
  const [asking, setAsking] = useState<Wanted["kind"] | null>(null);
  const names = useAskNames(own.access?.askWhom ?? []);
  const form = useId();
  if (own.failed) return <AccessFailed own={own} />;
  if (!own.access) return <Loading>{t("loading")}</Loading>;
  const { team, askWhom, requests } = own.access;
  return (
    <section aria-label={t("title", { team: team.name })} className="grid rounded-card border border-line bg-surface lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <h2 className="border-b border-line px-4 py-3 text-heading sm:px-5 lg:col-span-2">{t("readsOnly")}</h2>
      <div className="grid content-start gap-3 p-4 sm:p-5">
        <h3 className="text-control text-muted">{t("canNow")}</h3>
        {count === 0 ? <p className="text-control text-muted">{t("canNothing")}</p> : (
          <ul className="grid gap-2 text-control">
            {[t("canRead", { count }), t("canSearch")].map((text) => <li key={text} className="flex items-start gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />{text}</li>)}
          </ul>
        )}
        {count > 0 && <Link href="/search" className="flex min-h-11 items-center justify-self-start text-control font-semibold underline underline-offset-4">{t("goSearch")}</Link>}
        <h3 className={cn("text-control text-muted", count > 0 && "border-t border-line pt-3")}>{t("decide")}</h3>
        <Deciders people={askWhom} />
      </div>
      <div className="grid content-start gap-1 border-t border-line p-4 sm:p-5 lg:border-l lg:border-t-0">
        <h3 className="text-control text-muted">{t("canAsk")}</h3>
        <ul className="divide-y divide-line">
          {KINDS.map(({ kind, title, note, ask }) => {
            const own_ = requests.filter(({ wanted }) => wanted.kind === kind);
            const open = asking === kind;
            // Somebody can need several datasets, but has one access in the team.
            const mayAsk = kind === "dataset" || !own_.some(({ state }) => state === "waiting");
            return (
              <li key={kind} className="grid gap-4 py-4 last:pb-0">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1 basis-56"><p className="text-control font-semibold">{t(title)}</p><p className="text-control text-muted">{t(note)}</p></div>
                  {mayAsk && !open && <Button variant={count > 0 === (kind === "level") ? "primary" : "secondary"} aria-label={t(ask)} onClick={() => { own.forget(); setAsking(kind); }}>{t("askShort")}</Button>}
                </div>
                {own_.map((request) => <OwnRequestLine key={request.id} request={request} own={own} />)}
                {open && (
                  <div className="grid gap-4 rounded-card border border-line bg-background p-4">
                    {own.problem && <Notice tone="danger">{t(`problems.${own.problem}`)}</Notice>}
                    <AskForm id={form} kind={kind} onSend={(wanted, message) => void own.ask(wanted, message).then((ok) => { if (ok) setAsking(null); })} />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 text-caption text-muted max-sm:basis-full">{t("goesTo", { names })}</span>
                      <Button onClick={() => { own.forget(); setAsking(null); }}>{t("cancel")}</Button><Button type="submit" form={form} variant="primary" busy={own.busy}>{t("send")}</Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {own.problem && !asking && <Notice tone="danger">{t(`problems.${own.problem}`)}</Notice>}
      </div>
    </section>
  );
}
