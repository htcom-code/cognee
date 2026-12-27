import type { CogneeInstance } from "../instances/types";
import getSkills from "./getSkills";
import type { Skill } from "./types";

export interface SameNameSkill {
  datasetId: string;
  datasetName: string;
  /** False when the stored skill came from another folder: it stays, and a second one is added. */
  replaced: boolean;
}

/** The server identifies a skill by its folder as well; uploads go to `cognee-skills-<hash>/<slug>`. */
export function isUploadedAs(slug: string, skill: Pick<Skill, "sourceDir">): boolean {
  const [root, folder] = (skill.sourceDir ?? "").normalize("NFC").split(/[\\/]/).slice(-2);
  return folder === slug && /^cognee-skills-[0-9a-f]{16}$/.test(root);
}

/** The datasets that already have a skill called `slug`, compared as the server compares names. */
export default async function findSameNameSkills(
  instance: CogneeInstance,
  datasets: { id: string; name: string }[],
  slug: string,
): Promise<SameNameSkill[]> {
  const found = await Promise.all(
    datasets.map(async ({ id, name }) => {
      // Inactive skills are replaced too.
      const same = (await getSkills(instance, id, true)).filter((s) => s.name.normalize("NFC") === slug);
      return same.length
        ? [{ datasetId: id, datasetName: name, replaced: same.some((s) => isUploadedAs(slug, s)) }]
        : [];
    }),
  );
  return found.flat();
}
