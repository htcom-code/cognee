/** A way of working that an agent looks up and follows. The server keeps it in one dataset, so the same name can be in several. */
export interface Skill {
  id: string;
  dataset: { id: string; name: string };
  name: string;
  /** When an agent should use it. */
  note: string;
  tags: string[];
  active: boolean;
  /** Adding one with this name puts the new text in its place. Otherwise, as it came from another folder, there would be two of that name. */
  replaceable: boolean;
  mayDelete: boolean;
}

export interface SkillDetails extends Skill {
  /** All of its SKILL.md, also the lines at the top. */
  text: string;
  tools: string[];
  version: string | null;
  license: string | null;
  maintainer: { name: string; address: string | null } | null;
  source: string | null;
}

export interface Skills {
  skills: Skill[];
  /** All datasets of the team this person may read. `mayAdd` is for those who may edit it. */
  datasets: { id: string; name: string; mayAdd: boolean }[];
  /** The names of datasets that did not answer. What is in them is missing above. */
  unread: string[];
}

export type SkillProblem = "notAllowed" | "gone" | "offline" | "unknown";
export type SkillAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: SkillProblem };

export interface SkillServer {
  list(): Promise<SkillAnswer<Skills>>;
  read(datasetId: string, skillId: string): Promise<SkillAnswer<SkillDetails>>;
  /** Into each of the datasets. `failed` has the names of those it did not get into. */
  add(skill: { name: string; text: string; datasetIds: string[] }): Promise<SkillAnswer<{ skills: Skills; failed: string[] }>>;
  remove(datasetId: string, skillId: string): Promise<SkillAnswer<Skills>>;
}

/** The name as the server keeps it: small letters and digits of any script, with a line between words. Empty when there are none. */
export function savedName(name: string): string {
  return (name.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []).join("-");
}

/** The name a SKILL.md gives itself in the lines at its top. */
export function nameIn(text: string): string {
  const top = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  return (/^name:[ \t]*(.+)$/m.exec(top)?.[1] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
}
