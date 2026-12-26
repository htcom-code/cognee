import { Badge, Button, Checkbox, ChoiceCards, Loading, Notice } from "@cognee-ui/core";
import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { useAskBeforeLeaving } from "../shell/leaving";
import { ModelTable, type ModelsProps } from "./models";
import type { ModelsChosen, TeamModels, TeamSettingsAnswer, TeamSettingsProblem, TeamSettingsServer, TeamTools } from "./types";

interface Props { server: TeamSettingsServer; teamId: string }

/** What holds for the whole team: its AI tools and its language models. */
export function TeamSettings({ server, teamId, Models = ModelTable }: Props & { /** Another way to show the models. */ Models?: ComponentType<ModelsProps> }) {
  return <div className="grid gap-10"><Tools server={server} teamId={teamId} /><Language server={server} teamId={teamId} Models={Models} /></div>;
}

/** Keeps the answer of the last change, or why there was none. */
function useSaving<Value>(show: (answer: { ok: true; value: Value }) => void) {
  const [busy, setBusy] = useState(false), [told, setTold] = useState<TeamSettingsProblem | "saved" | null>(null);
  async function save(ask: () => Promise<TeamSettingsAnswer<Value>>) {
    if (busy) return false;
    setBusy(true);
    setTold(null);
    const answer = await ask();
    setBusy(false);
    setTold(answer.ok ? "saved" : answer.problem);
    if (answer.ok) show(answer);
    return answer.ok;
  }
  return { busy, told, save, forget: () => setTold(null) };
}

function Told({ told, saved }: { told: TeamSettingsProblem | "saved" | null; saved: string }) {
  const t = useTranslations("teamSettings.problems");
  return told && <Notice tone={told === "saved" ? "success" : "danger"}>{told === "saved" ? saved : t(told)}</Notice>;
}

function NotLoaded({ answer, retry }: { answer: { ok: false; problem: TeamSettingsProblem } | null; retry: () => void }) {
  const t = useTranslations("teamSettings");
  return answer ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice> : <Loading>{t("loading")}</Loading>;
}

function Tools({ server, teamId }: Props) {
  const t = useTranslations("teamSettings"), limit = useTranslations("teamSettings.limits"), note = useTranslations("teamSettings.usualNotes");
  const { answer, retry, show } = useAnswer(() => server.tools(teamId), `tools ${teamId}`);
  const { busy, told, save } = useSaving<TeamTools>(show);
  const tools = answer?.ok ? answer.value : null;
  const set = (next: Partial<TeamTools>) => tools && void save(() => server.setTools(teamId, { ...tools, ...next }));
  return (
    <section aria-label={t("tools")} className="grid gap-4">
      <div><h2 className="flex flex-wrap items-center gap-2 text-heading">{t("tools")}{tools && <Badge tone={tools.enabled ? "success" : "plain"}>{t(tools.enabled ? "isOn" : "isOff")}</Badge>}</h2><p className="max-w-prose text-control text-muted">{t("toolsNote")}</p></div>
      <Told told={told} saved={t("toolsSaved")} />
      {!answer?.ok ? <NotLoaded answer={answer} retry={retry} /> : (
        <div className="grid gap-5 rounded-card border border-line bg-surface p-4">
          <label className="flex min-h-11 cursor-pointer items-start gap-3"><Checkbox className="mt-0.5" checked={answer.value.enabled} disabled={busy} onCheckedChange={(is) => set({ enabled: is === true })} /><span><span className="block text-control font-medium">{t("allowTools")}</span><span className="block text-caption text-muted">{t("allowToolsNote")}</span></span></label>
          {answer.value.enabled && (
            <div className="grid gap-2">
              <div><h3 className="text-control font-semibold">{t("usual")}</h3><p className="text-caption text-muted">{t("usualNote")}</p></div>
              <ChoiceCards aria-label={t("usual")} className="sm:grid-cols-3" value={answer.value.usual} onChange={(usual) => set({ usual })} options={(["off", "read", "write"] as const).map((one) => ({ value: one, label: limit(one), note: note(one) }))} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Language({ server, teamId, Models }: Props & { Models: ComponentType<ModelsProps> }) {
  const t = useTranslations("teamSettings");
  const { answer, retry, show } = useAnswer(() => server.models(teamId), `models ${teamId}`);
  const { busy, told, save, forget } = useSaving<TeamModels>(show);
  const [wanted, setWanted] = useState<Partial<ModelsChosen>>({});
  const models = answer?.ok ? answer.value : null;
  const chosen = { analysis: models?.analysis ?? null, answers: models?.answers ?? null, ...wanted };
  const changed = !!models && (chosen.analysis !== models.analysis || chosen.answers !== models.answers);
  const asking = useAskBeforeLeaving(changed);
  return (
    <section aria-label={t("models")} className="grid gap-4">
      <div><h2 className="text-heading">{t("models")}</h2><p className="max-w-prose text-control text-muted">{t("modelsNote")}</p></div>
      {!models ? <NotLoaded answer={answer && !answer.ok ? answer : null} retry={retry} /> : (
        <>
          {models.choices.length === 0 && <Notice tone="info">{t("noChoices")}</Notice>}
          <Models models={models} chosen={chosen} busy={busy} onChange={(next) => { forget(); setWanted({ ...wanted, ...next }); }} />
          <Told told={told} saved={t("modelsSaved")} />
          {(models.choices.length > 0 || changed) && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              {changed && <span className="text-control text-muted">{t("notSaved")}</span>}
              <Button variant="primary" busy={busy} disabled={!changed} onClick={() => void save(() => server.setModels(teamId, chosen)).then((ok) => { if (ok) setWanted({}); })}>{t("save")}</Button>
            </div>
          )}
        </>
      )}
      {asking}
    </section>
  );
}
