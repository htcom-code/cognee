import { Badge, Button, Loading, Notice } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { useFresh } from "../shell/time";
import { Problem } from "./AppParts";
import { SourceMark } from "./parts";
import { Asker } from "./ServiceCard";
import type { SourceAnswer, SourceProblem, Sources, SourcesServer } from "./types";

/** The services cognee brings along, each on the page of the data sources or not. How many it concerns stands there before somebody hides one. */
export function BuiltInServices({ server }: { server: SourcesServer }) {
  const t = useTranslations("sources"), b = useTranslations("sources.builtIn"), { answer, retry, look, show } = useAnswer(() => server.list(), "builtIn"), [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<SourceProblem | null>(null);
  useFresh(look);
  async function run(id: string, ask: () => Promise<SourceAnswer<Sources>>): Promise<boolean> {
    setBusy(id); setProblem(null);
    const said = await ask();
    setBusy(null);
    if (said.ok) show(said); else setProblem(said.problem);
    return said.ok;
  }
  return (
    <section aria-label={b("title")} className="mt-3 grid scroll-mt-20 gap-3">
      <div><h2 className="text-heading">{b("title")}</h2><p className="max-w-prose text-control text-muted">{b("note")}</p></div>
      {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Problem problem={answer.problem} name="" action={<Button onClick={retry}>{t("retry")}</Button>} /> : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {answer.value.services.map((service) => {
            const { id, name, on, hidden, accounts, askers } = service, facts = [on ? t("app.accounts", { count: accounts ?? 0 }) : b("unused"), askers.length > 0 && b("waits", { count: askers.length })].filter(Boolean);
            return (
              <li key={id}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <SourceMark provider={service} />
                  <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold">{name}{hidden && <Badge>{b("hidden")}</Badge>}</p><p className="text-caption text-muted">{facts.join(" · ")}</p></div>
                  <Button className="shrink-0" aria-label={b(hidden ? "showNamed" : "hideNamed", { name })} busy={busy === id} disabled={busy !== null && busy !== id} onClick={() => void run(id, () => server.hide(id, !hidden))}>{b(hidden ? "show" : "hide")}</Button>
                </div>
                {/* Its card, where they stand otherwise, is gone. */}
                {hidden && askers.length > 0 && <div className="border-t border-line bg-sunken"><p className="px-4 pt-3 text-control">{b(on ? "showAnswers" : "showFirst")}</p><ul className="divide-y divide-line">{askers.map((one) => <li key={one.id}><Asker asker={one} name={name} busy={busy === id} onReject={(reason) => run(id, () => server.reject(id, one.id, reason))} /></li>)}</ul></div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
