import type { Translator } from "@/i18n/types";
import type { SetupConnectorCfg } from "./types";
import { imgIcon } from "./connectorHelpers";

/** Every automation connector, with its texts from the "connectors" messages. */
export const automationCards = (t: Translator<"connectors">): SetupConnectorCfg[] => [
  {
    key: "n8n",
    name: "n8n",
    cta: t("via.node"),
    description: t("about.n8n"),
    icon: imgIcon("/visuals/logos/n8n.svg", "n8n"),
    forAutomation: true,
    buildSteps: (baseUrl, apiKey, loading) => [
      { title: t("n8n.install"), description: t("n8n.installNote"), code: "n8n-nodes-cognee", codeToCopy: "n8n-nodes-cognee" },
      { title: t("n8n.credential"), description: t("n8n.credentialNote"), code: baseUrl, codeToCopy: `${baseUrl}\n${apiKey}`, loading },
      { title: t("test"), description: t("n8n.testNote") },
    ],
  },
  {
    key: "dify",
    name: "Dify",
    cta: t("via.plugin"),
    description: t("about.dify"),
    icon: imgIcon("/visuals/logos/dify.svg", "Dify"),
    forAutomation: true,
    buildSteps: (baseUrl, apiKey, loading) => [
      { title: t("dify.install"), description: t("dify.installNote"), code: "marketplace.dify.ai/plugin/topoteretes/cognee", codeToCopy: "https://marketplace.dify.ai/plugin/topoteretes/cognee" },
      // The Dify plugin needs the /api suffix — without it, validation passes (root /health) but every tool call 404s.
      { title: t("dify.configure"), description: t("dify.configureNote"), code: `${baseUrl}/api`, codeToCopy: `${baseUrl}/api\n${apiKey}`, loading },
      { title: t("dify.tools"), description: t("dify.toolsNote") },
      { title: t("test"), description: t("dify.testNote") },
    ],
  },
];
