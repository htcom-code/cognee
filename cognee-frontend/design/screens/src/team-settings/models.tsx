import { Badge, Notice, Select } from "@cognee-ui/core";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { Model, ModelsChosen, TeamModels } from "./types";

export interface ModelsProps { models: TeamModels; /** With what is not saved yet. */ chosen: ModelsChosen; busy: boolean; onChange: (next: Partial<ModelsChosen>) => void }
export const MODEL_USES = ["analysis", "answers"] as const;
export const FIXED_USES = ["images", "sound", "embedding"] as const;
/** The server has no word for its own model, and a choice needs one. */
const OWN = "-";

export const modelText = ({ provider, model }: Model) => `${provider} · ${model}`;
export const isMissing = ({ choices }: TeamModels, id: string | null) => id !== null && !choices.some((one) => one.id === id);

/** What can be chosen for one use, the model of the server first. */
export function useModelOptions({ models, chosen }: Pick<ModelsProps, "models" | "chosen">) {
  const t = useTranslations("teamSettings");
  return (use: keyof ModelsChosen) => ({
    value: chosen[use] ?? OWN, toChosen: (value: string) => (value === OWN ? null : value),
    options: [{ value: OWN, label: t("serverModel"), note: modelText(models.server[use]) }, ...models.choices.map(({ id, label, ...model }) => ({ value: id, label, note: modelText(model) }))],
  });
}

/** Work with a model that is gone fails, and the team has to hear of it. */
export function MissingModel({ models, chosen, use }: Pick<ModelsProps, "models" | "chosen"> & { use: keyof ModelsChosen }) {
  const t = useTranslations("teamSettings"), id = chosen[use];
  return id !== null && isMissing(models, id) && <Notice tone="danger">{t("missing", { id })}</Notice>;
}

/** Every use of a model with the one that does it, also those that cannot be changed: so it is seen where the content goes. */
export function ModelTable({ models, chosen, busy, onChange }: ModelsProps) {
  const t = useTranslations("teamSettings"), uses = useTranslations("teamSettings.uses"), notes = useTranslations("teamSettings.useNotes");
  const optionsOf = useModelOptions({ models, chosen });
  const { analysis, summaries } = models.server;
  const row = (use: (typeof MODEL_USES | typeof FIXED_USES)[number], model: Model | null, choice: ReactNode, more?: ReactNode) => (
    <li key={use} className="grid gap-3 px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64"><h3 className="text-control font-semibold">{uses(use)}</h3><p className="text-caption text-muted">{notes(use)}</p></div>
        <div className="grid min-w-0 gap-1 max-sm:basis-full sm:w-72">{choice}{model && <p className="break-words text-caption text-muted">{modelText(model)}</p>}</div>
      </div>
      {more}
    </li>
  );
  return (
    <div className="grid gap-6">
      <ul aria-label={t("models")} className="divide-y divide-line rounded-card border border-line bg-surface">
        {MODEL_USES.map((use) => {
          const { value, options, toChosen } = optionsOf(use), id = chosen[use];
          const model = id === null ? models.server[use] : models.choices.find((one) => one.id === id) ?? null;
          return row(use, model,
            models.choices.length === 0 && id === null ? <span className="text-control font-medium">{t("serverModel")}</span> : <Select aria-label={uses(use)} className="w-full" value={value} options={options} otherwise={id ?? undefined} disabled={busy} onChange={(next) => onChange({ [use]: toChosen(next) })} />,
            <>
              <MissingModel models={models} chosen={chosen} use={use} />
              {use === "analysis" && id === null && modelText(analysis) !== modelText(summaries) && <p className="text-caption text-muted">{t("summariesBy", { model: modelText(summaries) })}</p>}
            </>);
        })}
      </ul>
      <div className="grid gap-2">
        <div><h3 className="text-control font-semibold">{t("fixed")}</h3><p className="max-w-prose text-control text-muted">{t("fixedNote")}</p></div>
        <ul aria-label={t("fixed")} className="divide-y divide-line rounded-card border border-line bg-surface">
          {FIXED_USES.map((use) => row(use, models.server[use], <span><Badge>{t("serverModel")}</Badge></span>))}
        </ul>
      </div>
    </div>
  );
}
