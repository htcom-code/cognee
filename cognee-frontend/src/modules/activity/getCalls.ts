import { asRecords, asString, isRecord } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

export type CallSource = "web" | "mcp" | "api";

export interface CallDataset {
  /** "private": it exists, but the signed-in user may not read it, so the server sends no name. */
  state: "readable" | "private" | "deleted";
  name: string | null;
}

export interface Call {
  id: string;
  createdAt: string;
  userEmail: string | null;
  team: string | null;
  source: string;
  action: string;
  datasets: CallDataset[];
  target: string | null;
  success: boolean;
  durationMs: number;
}

export interface CallPage {
  /** Whether the server includes the calls of the other members of the team. */
  seesTeam: boolean;
  total: number;
  calls: Call[];
}

export interface CallFilters {
  /** Hours back from now, or null for everything that is kept. */
  hours: number | null;
  source: CallSource | null;
  success: boolean | null;
  userId: string | null;
}

export const CALLS_PER_PAGE = 50;

function asDataset(value: Record<string, unknown>): CallDataset {
  const name = asString(value.name);
  if (value.state === "readable" && name) return { state: "readable", name };
  return { state: value.state === "deleted" ? "deleted" : "private", name: null };
}

/** Who called the server and what they did, newest first. The server decides whose calls these are. */
export async function getCalls(filters: CallFilters, page: number, instance: CogneeInstance): Promise<CallPage> {
  const params = new URLSearchParams({ limit: String(CALLS_PER_PAGE), offset: String(page * CALLS_PER_PAGE) });
  if (filters.hours !== null) params.set("since", new Date(Date.now() - filters.hours * 3_600_000).toISOString());
  if (filters.source) params.set("source", filters.source);
  if (filters.success !== null) params.set("success", String(filters.success));
  if (filters.userId) params.set("user_id", filters.userId);

  const response = await instance.fetch(`/v1/activity/calls?${params.toString()}`);
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error("Unexpected answer from the activity log.");
  return {
    seesTeam: body.seesTeam === true,
    total: typeof body.total === "number" ? body.total : 0,
    calls: asRecords(body.calls).map((call) => ({
      id: asString(call.id) ?? "",
      createdAt: asString(call.createdAt) ?? "",
      userEmail: asString(call.userEmail),
      team: asString(call.team),
      source: asString(call.source) ?? "",
      action: asString(call.action) ?? "",
      datasets: asRecords(call.datasets).map(asDataset),
      target: asString(call.target),
      success: call.success === true,
      durationMs: typeof call.durationMs === "number" ? call.durationMs : 0,
    })),
  };
}
