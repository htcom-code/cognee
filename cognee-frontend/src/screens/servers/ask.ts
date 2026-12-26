import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";

export type Asked<Body> = { ok: true; body: Body } | { ok: false; status: number | null };

/** Send a request to the backend. A failure is an answer too: its status, or null when nothing came back. */
export async function ask<Body>(method: string, path: string, body?: unknown): Promise<Asked<Body>> {
  try {
    const response = await localFetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { ok: true, body: (await response.json()) as Body };
  } catch (error) {
    return { ok: false, status: error instanceof HttpError ? error.status : null };
  }
}

/** The problem of a screen for a status. Null is "offline", and a status that is not named is "unknown". */
export function problemOf<const Names extends Record<number, string>>(
  status: number | null, names: Names,
): Names[keyof Names] | "offline" | "unknown" {
  if (status === null) return "offline";
  return (names[status] as Names[keyof Names] | undefined) ?? "unknown";
}
