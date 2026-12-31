import { Button, Dialog, Loading, Notice } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { useHomeSteps } from "./home-steps";
import { loadProblem, useHome } from "./parts";
import { Steps } from "./Steps";
import type { StartServer } from "./types";

/** The steps of the first page once more, over the page one is on. Also when all of them are done. */
export function StepsWindow({ server, teamId, onClose }: { server: Pick<StartServer, "home">; teamId: string; onClose: () => void }) {
  const t = useTranslations("start"), help = useTranslations("shell.help"), problems = useTranslations("loadProblems");
  const { home, failed, retry } = useHome({ server, teamId }), { steps } = useHomeSteps(home, { onGo: onClose });
  return (
    <Dialog title={t("again.title")} description={t("again.note")} closeLabel={help("close")} onClose={onClose}>
      {home ? <div className="pt-2"><Steps steps={steps} inWindow /></div> : failed ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{problems(loadProblem(failed))}</Notice> : <Loading>{t("loading")}</Loading>}
    </Dialog>
  );
}
