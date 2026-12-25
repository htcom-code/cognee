import type { ReactNode } from "react";
import { openclawSkillInstall, genericSkillInstall } from "@/data/prompts";
import { terminalName } from "@/modules/integrations/agentSetupSteps";
import { curlBin, exportEnvVar, homePath } from "@/utils/osCommands";
import type { PreferredOs } from "@/ui/layout/OsPreferenceContext";
import type { Translator } from "@/i18n/types";

export interface AciStepDef {
  title: string;
  description: string;
  code?: string;
  codeToCopy?: string;
  loading?: boolean;
  codeBlocks?: { code: string; toCopy?: string; label?: string }[];
  skillPath?: string;
  skillContent?: string;
  /** Numbered terminal block with one "copy the lot" button — the shape the
   *  onboarding flow uses. */
  lines?: string[];
  copyLabel?: string;
  /** Extra visual below the block (the status-line callout). */
  content?: ReactNode;
}

export type AciAgentKey = "upload" | "claude-code" | "codex" | "openclaw" | "api-mcp";

export interface AciCardConfig {
  key: AciAgentKey;
  name: string;
  /** One-line card description — kept short so it never wraps in the card grid. */
  description: string;
  /** Fixed card width (px). Content-based, not equal-stretch: agents ~248,
   *  API/MCP a touch narrower, Company Dataset a touch wider. */
  width: number;
}

export const cardsCfg = (t: Translator<"overview">): AciCardConfig[] => [
  { key: "claude-code", name: "Claude Code",   description: t("cards.claudeCode"),     width: 248 },
  { key: "codex",       name: "Codex",         description: t("cards.codex"),     width: 248 },
  { key: "openclaw",    name: "Openclaw",       description: t("cards.openclaw"),         width: 248 },
  { key: "api-mcp",     name: "API / MCP",      description: t("cards.api"),         width: 228 },
  { key: "upload",      name: t("companyDataset"),  description: t("cards.upload"),   width: 268 },
];

interface StepOptions {
  baseUrl: string;
  resolvedKey: string;
  isInitializing: boolean;
  os: PreferredOs;
}

export function getSteps(key: AciAgentKey, opts: StepOptions, t: Translator<"connectors">): AciStepDef[] {
  const { baseUrl, resolvedKey, isInitializing, os } = opts;

  // Shell exports, not the ~/.cognee/.env file — only the Claude Code and Codex
  // plugins read that file, and neither reaches this function any more:
  // AgentConnectionSection routes them straight to AgentSetupModal, which
  // builds their steps from agentSetupSteps() itself (see SetupConnectorCfg).
  // Openclaw and API / MCP go on to run a skill that curls with
  // "X-Api-Key: $COGNEE_API_KEY", so they need the variables in the shell's
  // own environment (CLO-532).
  const credStep: AciStepDef = {
    title: t("credentials"),
    description: t("credentialsNote", { terminal: terminalName(os, t) }),
    code: exportEnvVar(os, "COGNEE_BASE_URL", baseUrl),
    codeToCopy: `${exportEnvVar(os, "COGNEE_BASE_URL", baseUrl)}\n${exportEnvVar(os, "COGNEE_API_KEY", resolvedKey)}`,
    loading: isInitializing,
  };

  if (key === "openclaw") return [
    credStep,
    {
      title: t("installSkill"),
      description: t("installSkillNote"),
      skillPath: homePath(os, "/.openclaw/skills/cognee/SKILL.md"),
      skillContent: openclawSkillInstall(os),
    },
    {
      title: t("test"),
      description: t("testOpenclaw"),
    },
  ];

  if (key === "api-mcp") return [
    credStep,
    {
      title: t("queryApi"),
      description: t("queryApiNote"),
      code: `${curlBin(os)} -X POST ${baseUrl}/api/v1/recall`,
      codeToCopy: os === "windows"
        ? `${curlBin(os)} -X POST ${baseUrl}/api/v1/recall -H "X-Api-Key: ${resolvedKey}" -H "Content-Type: application/json" -d '{"query": "What are the main entities?"}'`
        : `curl -X POST ${baseUrl}/api/v1/recall \\\n  -H "X-Api-Key: ${resolvedKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"query": "What are the main entities?"}'`,
      loading: isInitializing,
    },
    {
      title: t("orSkill"),
      description: t("orSkillNote"),
      code: "skills/cognee/SKILL.md",
      codeToCopy: genericSkillInstall(os),
    },
    {
      title: t("test"),
      description: t("testAgent"),
    },
  ];

  return [];
}
