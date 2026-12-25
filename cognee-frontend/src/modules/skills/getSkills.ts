import { CogneeInstance } from "../instances/types";
import { mapSkill, type Skill, type SkillRaw } from "./types";

// The most the server returns per request.
const PAGE_SIZE = 1000;

/**
 * List all skills available in a dataset, with publisher metadata.
 * Backed by GET /v1/skills?dataset_id=... on the tenant cognee pod.
 */
export default async function getSkills(
  instance: CogneeInstance,
  datasetId: string,
  includeInactive = false,
): Promise<Skill[]> {
  const params = new URLSearchParams({ dataset_id: datasetId, limit: String(PAGE_SIZE) });
  if (includeInactive) params.set("include_inactive", "true");

  const skills: Skill[] = [];
  for (;;) {
    params.set("offset", String(skills.length));
    const response = await instance.fetch(`/v1/skills/?${params.toString()}`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    });
    const page: SkillRaw[] = await response.json();
    if (!Array.isArray(page)) throw new Error(`Listing skills failed (HTTP ${response.status})`);
    skills.push(...page.map(mapSkill));
    if (page.length < PAGE_SIZE) return skills;
  }
}
