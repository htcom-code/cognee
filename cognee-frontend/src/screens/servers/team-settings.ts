import type { TeamModels, TeamSettingsAnswer, TeamSettingsServer } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";
import { toTools, type TeamMcpBody } from "./team";

const failed = (status: number | null): TeamSettingsAnswer<never> => ({ ok: false, problem: problemOf(status, { 400: "notOffered", 403: "notAllowed" }) });

async function tools(teamId: string) {
  const answer = await ask<TeamMcpBody>("GET", `/v1/permissions/mcp?tenant_id=${teamId}`);
  return answer.ok ? { ok: true as const, value: toTools(answer.body) } : failed(answer.status);
}

async function models(teamId: string): Promise<TeamSettingsAnswer<TeamModels>> {
  const answer = await ask<TeamModels>("GET", `/v1/permissions/tenants/${teamId}/llm`);
  return answer.ok ? { ok: true, value: answer.body } : failed(answer.status);
}

export const teamSettingsServer: TeamSettingsServer = {
  tools,
  async setTools(teamId, { enabled, usual }) {
    const answer = await ask("PUT", `/v1/permissions/tenants/${teamId}/mcp`, { enabled, defaultScope: usual });
    return answer.ok ? { ok: true, value: { enabled, usual } } : failed(answer.status);
  },
  models,
  async setModels(teamId, { analysis, answers }) {
    const answer = await ask("PUT", `/v1/permissions/tenants/${teamId}/llm`, { analysis, answers });
    return answer.ok ? models(teamId) : failed(answer.status);
  },
};
