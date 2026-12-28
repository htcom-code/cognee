import { Avatar } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { useAgo } from "../shell/time";
import type { TeamAgent } from "./types";

/** The accounts of AI tools in the team, those that cannot do anything now too. They are only shown: the person who made one deletes its keys. */
export function TeamAgents({ agents }: { agents: TeamAgent[] }) {
  const t = useTranslations("team.agents"), ago = useAgo();
  if (agents.length === 0) return null;
  return (
    <section aria-label={t("title")} className="mt-3 grid gap-2">
      <h2 className="text-heading">{t("title")} <span className="text-control font-normal text-muted">{agents.length}</span></h2>
      <p className="max-w-2xl text-control text-muted">{t("note")}</p>
      <ul className="divide-y divide-line rounded-card border border-line bg-surface">{agents.map(({ id, name, createdBy, hasKey, lastUsedAt }) => (
        <li key={id} className="flex items-center gap-3 px-4 py-3">
          <Avatar kind="agent" name={name} />
          <span className="min-w-0 flex-1"><span className="block break-words text-control font-medium">{name}</span><span className="block break-words text-caption text-muted">{t("by", { email: createdBy })} · {!hasKey ? t("noKey") : lastUsedAt ? t("used", { ago: ago(lastUsedAt) }) : t("neverUsed")}</span></span>
        </li>
      ))}</ul>
    </section>
  );
}
