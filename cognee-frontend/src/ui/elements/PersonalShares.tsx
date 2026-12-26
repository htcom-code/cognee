"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader } from "@mantine/core";
import DecisionDialog from "@/app/(app)/settings/elements/DecisionDialog";
import { useAccount } from "@/modules/accounts/useAccount";
import { agentDisplayName } from "@/modules/agents/getAgents";
import type { DatasetPermission } from "@/modules/permissions/accessLevels";
import { getPersonalGrants, getSystemGrants, setShare, type PersonalGrant } from "@/modules/permissions/teamShares";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { useFilter } from "@/ui/layout/FilterContext";
import { notifyError } from "@/utils/notifyError";

// Replacing a document takes "delete" as well, which is what a tool that writes does.
const LEVELS = { none: [], view: ["read"], edit: ["read", "write"], editAndDelete: ["read", "write", "delete"] } as const satisfies Record<string, readonly DatasetPermission[]>;
type Level = keyof typeof LEVELS;
const LEVEL_NAMES = Object.keys(LEVELS) as Level[];

/** The level that is exactly these permissions, or null for a set given outside of this dialog. */
function levelOf(permissions: readonly DatasetPermission[]): Level | null {
  return LEVEL_NAMES.find((level) => LEVELS[level].length === permissions.length && LEVELS[level].every((permission) => permissions.includes(permission))) ?? null;
}

interface PersonalSharesProps {
  datasetId: string;
  onShared: (principalId: string, permissions: string) => void;
  /** The signed-in person ended their own share, so there is nothing left to decide here. */
  onLeft: () => void;
}

/** Everybody a dataset is or can be given to personally: people, agents and system accounts, each with their level. */
export default function PersonalShares({ datasetId, onShared, onLeft }: PersonalSharesProps): ReactElement {
  const t = useTranslations("share");
  const tPermissions = useTranslations("settings.shares.permissions");
  const tErr = useTranslations("errors");
  const { cogniInstance } = useCogniInstance();
  const { data: account } = useAccount();
  const { agents, agentsError } = useFilter();
  const queryClient = useQueryClient();
  const [ending, setEnding] = useState<PersonalGrant | null>(null);

  const queryKey = ["dataset-personal-shares", datasetId];
  const { data, isError } = useQuery({
    queryKey,
    queryFn: async () => {
      const [grants, systemAccounts] = await Promise.all([getPersonalGrants(datasetId, cogniInstance!), getSystemGrants(datasetId, cogniInstance!)]);
      return { grants, systemAccounts };
    },
    enabled: Boolean(cogniInstance),
    retry: false,
  });
  const change = useMutation({
    mutationFn: ({ principal, level }: { principal: PersonalGrant; level: Level }) => setShare(principal.id, datasetId, LEVELS[level], cogniInstance!),
    onSuccess: (_, { principal, level }) => {
      if (level !== "none") onShared(principal.id, LEVELS[level].join("+"));
      else if (principal.id === account?.id) onLeft();
    },
    onError: (error) => notifyError(t("failed"), error, tErr),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (isError) return <span role="alert" style={{ fontSize: 13, color: "rgba(237,236,234,0.58)", padding: "16px 0" }}>{t("sharesFailed")}</span>;
  if (!data) {
    return (
      <span style={{ fontSize: 13, color: "rgba(237,236,234,0.58)", padding: "16px 0", display: "flex", alignItems: "center", gap: 8 }}>
        <Loader size={12} color="rgba(237,236,234,0.58)" />
        {t("loading")}
      </span>
    );
  }

  // Those who have it, then who else can get it here.
  const given = new Set(data.grants.map(({ id }) => id));
  const nothing = { isOwner: false, permissions: [], stillThrough: [] };
  const everybody: PersonalGrant[] = [
    ...data.grants,
    ...data.systemAccounts.filter(({ id }) => !given.has(id)).map(({ id, name }) => ({ ...nothing, id, name, kind: "system" as const })),
    ...agents.filter(({ id }) => !given.has(id)).map((agent) => ({ ...nothing, id: agent.id, name: agent.is_agent ? agent.agent_type : agent.email, kind: agent.is_agent ? "agent" as const : "person" as const })),
  ];

  const nameOf = (principal: PersonalGrant) => principal.kind === "agent" ? agentDisplayName(principal.name.replace(/[-_]/g, " ")) : principal.name;
  const waysOf = (principal: PersonalGrant) => principal.stillThrough.map((way) => t(`through.${way}`));

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {everybody.map((principal) => {
          const name = nameOf(principal);
          const level = levelOf(principal.permissions);
          // Agents of one kind share a name, so their own mark tells them apart.
          const mark = agents.find(({ id, is_agent }) => is_agent && id === principal.id)?.agent_short_id;
          return (
            <div key={principal.id} role="group" aria-label={name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.08)" }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 500, color: "#EDECEA", overflowWrap: "anywhere" }}>{name}</span>
                <span style={{ fontSize: 12, color: "rgba(237,236,234,0.58)" }}>{t(`kinds.${principal.kind}`)}{mark && ` · ${mark}`}</span>
                {!principal.isOwner && principal.stillThrough.length > 0 && (
                  <span style={{ fontSize: 12, color: "rgba(237,236,234,0.58)" }}>{t("alsoThrough", { ways: waysOf(principal).join(", ") })}</span>
                )}
              </div>
              {principal.isOwner ? <span style={{ fontSize: 12, color: "#EDECEA" }}>{t("owner")}</span> : (
                <select
                  aria-label={t("accessOf", { name })}
                  value={level ?? "other"}
                  disabled={change.isPending}
                  onChange={(event) => {
                    const chosen = event.target.value as Level;
                    if (chosen === "none") setEnding(principal);
                    else change.mutate({ principal, level: chosen });
                  }}
                  className="cursor-pointer"
                  style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "5px 8px", fontSize: 12, color: "#EDECEA", fontFamily: "inherit", maxWidth: 200 }}
                >
                  {LEVEL_NAMES.map((option) => <option key={option} value={option}>{t(`levels.${option}`)}</option>)}
                  {level === null && <option value="other" disabled>{principal.permissions.map((permission) => tPermissions(permission)).join(", ")}</option>}
                </select>
              )}
            </div>
          );
        })}
      </div>
      {agentsError && <span role="alert" style={{ fontSize: 12, color: "rgba(237,236,234,0.58)" }}>{t("agentsFailed")}</span>}
      {ending && (
        <DecisionDialog
          title={t("endQuestion", { name: nameOf(ending) })}
          note={[t("endNote"), ...(ending.stillThrough.length > 0 ? [t("endStillThrough", { ways: waysOf(ending).join(", ") })] : [])].join(" ")}
          confirm={t("stopSharing")}
          asksReason={false}
          onConfirm={() => change.mutate({ principal: ending, level: "none" })}
          onClose={() => setEnding(null)}
        />
      )}
    </>
  );
}
