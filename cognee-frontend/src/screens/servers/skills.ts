import type { Dataset, Skill, SkillAnswer, Skills, SkillServer } from "@cognee-ui/screens";
import { isUploadedAs } from "@/modules/skills/findSameNameSkills";
import getSkill from "@/modules/skills/getSkill";
import getSkills from "@/modules/skills/getSkills";
import rememberSkill from "@/modules/skills/rememberSkill";
import type { Skill as StoredSkill } from "@/modules/skills/types";
import { localInstance } from "@/modules/instances/localInstance";
import { ask, asked, problemOf, type Asked } from "./ask";
import { listDatasets } from "./datasets";

const failed = ({ status }: Extract<Asked<never>, { ok: false }>) => ({ ok: false, problem: problemOf(status, { 403: "notAllowed", 404: "gone" }) }) as const;

const toSkill = (one: StoredSkill, { id, name, level }: Dataset): Skill => ({
  id: one.id, dataset: { id, name }, name: one.name, note: one.description, tags: one.tags, active: one.isActive,
  replaceable: isUploadedAs(one.name.normalize("NFC"), one), mayDelete: level === "editAndDelete",
});

/** The datasets of the team, or why they are not known. */
async function datasets(): Promise<SkillAnswer<Dataset[]>> {
  const answer = await listDatasets();
  return answer.ok ? { ok: true, value: answer.value.datasets } : { ok: false, problem: answer.problem };
}

async function list(): Promise<SkillAnswer<Skills>> {
  const all = await datasets();
  if (!all.ok) return all;
  const found = await Promise.all(all.value.map(async (dataset) => ({ dataset, answer: await asked(() => getSkills(localInstance, dataset.id, true)) })));
  return { ok: true, value: {
    skills: found.flatMap(({ dataset, answer }) => answer.ok ? answer.body.map((one) => toSkill(one, dataset)) : []),
    datasets: all.value.map(({ id, name, level }) => ({ id, name, mayAdd: level !== "view" })),
    unread: found.flatMap(({ dataset, answer }) => answer.ok ? [] : [dataset.name]),
  } };
}

export const skillServer: SkillServer = {
  list,
  async read(datasetId, skillId) {
    const [all, answer] = await Promise.all([datasets(), asked(() => getSkill(localInstance, datasetId, skillId))]);
    if (!all.ok) return all;
    if (!answer.ok) return failed(answer);
    const dataset = all.value.find(({ id }) => id === datasetId), one = answer.body;
    if (!dataset) return { ok: false, problem: "gone" };
    return { ok: true, value: {
      ...toSkill(one, dataset), text: one.text ?? "", tools: one.declaredTools, version: one.version ?? null, license: one.license ?? null,
      maintainer: one.maintainer ? { name: one.maintainer, address: one.maintainerUrl ?? null } : null, source: one.sourceRepoUrl ?? null,
    } };
  },
  async add({ name, text, datasetIds }) {
    const content = new Blob([text], { type: "text/markdown" });
    const added = await Promise.all(datasetIds.map(async (id) => ({ id, answer: await asked(() => rememberSkill(id, name, content, localInstance)) })));
    const refused = added.flatMap(({ id, answer }) => answer.ok ? [] : [{ id, answer }]);
    // When it got into none of them, nothing changed, and the reason says more than the names.
    if (refused.length === datasetIds.length) return failed(refused[0].answer);
    const skills = await list();
    if (!skills.ok) return skills;
    return { ok: true, value: { skills: skills.value, failed: refused.map(({ id }) => skills.value.datasets.find((one) => one.id === id)?.name ?? id) } };
  },
  async remove(datasetId, skillId) {
    const removed = await ask("DELETE", `/v1/skills/${encodeURIComponent(skillId)}?${new URLSearchParams({ dataset_id: datasetId })}`);
    return removed.ok ? list() : failed(removed);
  },
};
