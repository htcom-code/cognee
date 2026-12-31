import { Button, Loading, Notice } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { OneRelease } from "./parts";
import type { NewsServer } from "./types";

/** What came with every version up to the one that runs, at /news. It stands inside of the AppShell, and the help leads to it. */
export function NewsPage({ server }: { server: NewsServer }) {
  const t = useTranslations("news"), title = useTranslations("shell.help.links")("releases"), problems = useTranslations("loadProblems");
  const { answer, retry } = useAnswer(() => server.releases(), "news");
  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <div className="min-w-0"><h1 className="text-title">{title}</h1>{answer?.ok && <p className="wrap-anywhere text-body text-muted">{t("running", { version: answer.value.running })}</p>}</div>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{problems(answer.problem)}</Notice>
        : answer.value.releases.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{t("none")}</p>
        : answer.value.releases.map((release) => <OneRelease key={release.version} release={release} runs={release.version === answer.value.running} />)}
    </div>
  );
}
