import type { MemberLevel } from "../members/types";

/** What the AI tools of somebody may do in a team at most. They never do more than the person. */
export type ToolLimit = "off" | MemberLevel;

/** For the whole team. `usual` holds for those without a limit of their own, and is never "admin". */
export interface TeamTools { enabled: boolean; usual: Exclude<ToolLimit, "admin"> }

export interface Model { provider: string; model: string }
/** One that whoever runs the server offers. */
export interface ModelChoice extends Model { id: string; label: string }

/** The id of a choice, or null for the model of the server. */
export interface ModelsChosen {
  /** Reads documents into the graph, and sums them up. */
  analysis: string | null;
  /** Answers questions, and does every other work with text. */
  answers: string | null;
}

export interface TeamModels extends ModelsChosen {
  /** Empty when the server offers no other. A chosen id that is not in it fails, and nothing goes to another model instead. */
  choices: ModelChoice[];
  /** What the server uses by itself. Images, sound and the search index always use these. */
  server: Record<"analysis" | "summaries" | "answers" | "images" | "sound" | "embedding", Model>;
}

export type TeamSettingsProblem = "notAllowed" | "notOffered" | "offline" | "unknown";
export type TeamSettingsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: TeamSettingsProblem };

/** For those who manage the team. */
export interface TeamSettingsServer {
  tools(teamId: string): Promise<TeamSettingsAnswer<TeamTools>>;
  /** Connected tools follow at once. */
  setTools(teamId: string, tools: TeamTools): Promise<TeamSettingsAnswer<TeamTools>>;
  models(teamId: string): Promise<TeamSettingsAnswer<TeamModels>>;
  /** Counts for new work. */
  setModels(teamId: string, chosen: ModelsChosen): Promise<TeamSettingsAnswer<TeamModels>>;
}
