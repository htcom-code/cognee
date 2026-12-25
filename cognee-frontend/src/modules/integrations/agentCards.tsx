import {
  OPENCLAW_PROMPT,
  MCP_STDIO_CONFIG, HERMES_MCP_CONFIG, genericSkillInstall, fillTemplate,
} from "@/data/prompts";
import type { ReactNode } from "react";
import type { Translator } from "@/i18n/types";
import { agentSetupSteps } from "./agentSetupSteps";
import type { SetupConnectorCfg } from "./types";
import {
  bold, imgIcon, credStep, ApiIcon,
  installUvStep, InfoBox, ConfigPreview, CursorConfigPreview, GeminiConfigPreview,
} from "./connectorHelpers";

const docsLink = (chunks: ReactNode): ReactNode => (
  <a href="https://docs.cognee.ai/cognee-cloud/agent-integrations/vscode" target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-cognee-lavender)", textDecoration: "underline" }}>{chunks}</a>
);

/** Every agent connector, with its texts from the "connectors" messages. */
export const agentCards = (t: Translator<"connectors">): SetupConnectorCfg[] => [
  {
    key: "claude-code",
    name: "Claude Code",
    cta: t("via.plugin"),
    description: t("about.claudeCode"),
    icon: imgIcon("/visuals/logos/claude.svg", "Claude Code"),
    osAware: true,
    buildSteps: (baseUrl, apiKey, loading, os) =>
      agentSetupSteps("claude-code", { os, baseUrl, apiKey, loading }, t),
  },
  {
    key: "codex",
    name: "Codex",
    cta: t("via.plugin"),
    description: t("about.codex"),
    icon: imgIcon("/visuals/logos/codex.svg", "Codex"),
    osAware: true,
    buildSteps: (baseUrl, apiKey, loading, os) =>
      agentSetupSteps("codex", { os, baseUrl, apiKey, loading }, t),
  },
  {
    key: "openclaw",
    name: "OpenClaw",
    cta: t("via.prompts"),
    description: t("about.openclaw"),
    icon: imgIcon("/visuals/logos/openclaw.svg", "OpenClaw"),
    osAware: true,
    buildSteps: (baseUrl, apiKey, loading, os) => [
      credStep(baseUrl, apiKey, loading, os, t),
      // OpenClaw only loads AGENTS.md from its workspace directory, not the project root.
      { title: t("openclaw.create"), description: t("openclaw.createNote"), code: "~/.openclaw/workspace/AGENTS.md", codeToCopy: `mkdir -p ~/.openclaw/workspace && [ -f ~/.openclaw/workspace/AGENTS.md ] && cp ~/.openclaw/workspace/AGENTS.md ~/.openclaw/workspace/AGENTS.md.bak; cat > ~/.openclaw/workspace/AGENTS.md << 'COGNEE_EOF'\n${OPENCLAW_PROMPT}\nCOGNEE_EOF` },
      { title: t("test"), description: t("openclaw.testNote") },
    ],
  },
  {
    key: "claude-desktop",
    name: "Claude Desktop",
    cta: t("via.mcp"),
    description: t("about.claudeDesktop"),
    icon: imgIcon("/visuals/logos/claude.svg", "Claude Desktop"),
    buildSteps: (baseUrl, apiKey, loading) => [
      installUvStep(t),
      {
        title: t("desktop.open"),
        description: t.rich("desktop.openNote", bold),
      },
      {
        title: t("desktop.add"),
        description: t.rich("desktop.addNote", bold),
        content: <ConfigPreview baseUrl={baseUrl} apiKey={apiKey} loading={loading} />,
      },
      {
        title: t("desktop.test"),
        description: t.rich("desktop.testNote", bold),
        code: "What do you know from cognee?",
        content: (
          <div style={{ marginTop: 12 }}><InfoBox>{t.rich("desktop.trouble", bold)}</InfoBox></div>
        ),
      },
    ],
  },
  {
    key: "cursor",
    name: "Cursor",
    cta: t("via.mcp"),
    description: t("about.cursor"),
    icon: imgIcon("/visuals/logos/cursor.svg", "Cursor"),
    buildSteps: (baseUrl, apiKey, loading) => [
      installUvStep(t),
      {
        title: t("cursor.open"),
        description: t.rich("cursor.openNote", bold),
      },
      {
        title: t("cursor.add"),
        description: t.rich("cursor.addNote", bold),
        content: <CursorConfigPreview baseUrl={baseUrl} apiKey={apiKey} loading={loading} />,
      },
      {
        title: t("cursor.test"),
        description: t.rich("cursor.testNote", bold),
        code: "What do you know from cognee?",
        content: (
          <div style={{ marginTop: 12 }}><InfoBox>{t.rich("cursor.trouble", bold)}</InfoBox></div>
        ),
      },
    ],
  },
  {
    key: "hermes",
    name: "Hermes Agent",
    cta: t("via.mcp"),
    description: t("about.hermes"),
    icon: imgIcon("/visuals/logos/hermes.svg", "Hermes Agent"),
    buildSteps: (baseUrl, apiKey, loading) => [
      { title: t("configure", { name: "Hermes Agent" }), description: t("hermesNote"), code: "~/.hermes/config.yaml", codeToCopy: fillTemplate(HERMES_MCP_CONFIG, baseUrl, apiKey), loading },
      { title: t("test"), description: t("testTool", { name: "Hermes" }) },
    ],
  },
  {
    key: "vscode",
    name: "VS Code",
    cta: t("via.extension"),
    description: t("about.vscode"),
    icon: imgIcon("/visuals/logos/vscode.svg", "VS Code"),
    buildSteps: (baseUrl, apiKey, loading) => [
      {
        title: t("vscode.install"),
        description: t.rich("vscode.installNote", bold),
      },
      {
        title: t("vscode.setUp"),
        description: t.rich("vscode.setUpNote", bold),
        codeBlocks: [
          { label: t("endpoint"), code: baseUrl, loading },
          { label: t("apiKey"), code: apiKey, loading },
        ],
      },
      {
        title: t("vscode.commands"),
        description: t.rich("vscode.commandsNote", { ...bold, docs: docsLink }),
      },
    ],
  },
  {
    key: "gemini-cli",
    name: "Gemini CLI",
    cta: t("via.mcp"),
    description: t("about.gemini"),
    icon: imgIcon("/visuals/logos/gemini.svg", "Gemini CLI"),
    buildSteps: (baseUrl, apiKey, loading) => [
      installUvStep(t),
      {
        title: t("gemini.open"),
        description: t.rich("gemini.openNote", bold),
        code: "~/.gemini/settings.json",
      },
      {
        title: t("gemini.add"),
        description: t.rich("gemini.addNote", bold),
        content: <GeminiConfigPreview baseUrl={baseUrl} apiKey={apiKey} loading={loading} />,
      },
      {
        title: t("gemini.test"),
        description: t.rich("gemini.testNote", bold),
        codeBlocks: [
          { label: t("gemini.start"), code: "gemini" },
          { label: t("gemini.confirm"), code: "/mcp" },
          { label: t("gemini.ask"), code: "What do you know from cognee?" },
        ],
        content: (
          <div style={{ marginTop: 12 }}><InfoBox>{t.rich("gemini.trouble", bold)}</InfoBox></div>
        ),
      },
    ],
  },
  {
    key: "cline",
    name: "Cline",
    cta: t("via.mcp"),
    description: t("about.cline"),
    icon: imgIcon("/visuals/logos/cline.svg", "Cline"),
    buildSteps: (baseUrl, apiKey, loading) => [
      { title: t("configure", { name: "Cline" }), description: t("clineNote"), code: '{ "mcpServers": { "cognee": … } }', codeToCopy: fillTemplate(MCP_STDIO_CONFIG, baseUrl, apiKey), loading },
      { title: t("test"), description: t("testTool", { name: "Cline" }) },
    ],
  },
  {
    key: "https-api",
    name: "API / MCP",
    cta: t("via.api"),
    description: t("about.api"),
    icon: <ApiIcon />,
    osAware: true,
    buildSteps: (baseUrl, apiKey, loading, os) => [
      credStep(baseUrl, apiKey, loading, os, t),
      {
        title: t("queryApi"),
        description: t("queryApiNote"),
        code: `curl -X POST ${baseUrl}/api/v1/recall`,
        codeToCopy: fillTemplate(
          'curl -X POST {{BASE_URL}}/api/v1/recall \\\n  -H "X-Api-Key: {{API_KEY}}" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"query": "What are the main entities?"}\'',
          baseUrl, apiKey,
        ),
        loading,
      },
      {
        title: t("orSkill"),
        description: t("orSkillApiNote"),
        code: "skills/cognee/SKILL.md",
        codeToCopy: genericSkillInstall("mac"),
      },
      { title: t("test"), description: t("testAgent") },
    ],
  },
];
