import localFetch from "@/modules/instances/localFetch";
import { HttpError, isApiErrorBody } from "@/services/http/errors";

/** `code` is the server's name for the reason, where one status has more than one. */
export type Asked<Body> = { ok: true; body: Body } | { ok: false; status: number | null; code?: string };

function codeOf({ body }: HttpError): string | undefined {
  return isApiErrorBody(body) && typeof body.code === "string" ? body.code : undefined;
}

/** Send a request to the backend, as JSON or as a form. A failure is an answer too: its status, or null when nothing came back. */
export async function ask<Body>(method: string, path: string, body?: unknown): Promise<Asked<Body>> {
  const isForm = body instanceof URLSearchParams;
  try {
    const response = await localFetch(path, {
      method,
      headers: body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
      body: body === undefined || isForm ? body : JSON.stringify(body),
    });
    // 204 has no body to read.
    return { ok: true, body: (response.status === 204 ? undefined : await response.json()) as Body };
  } catch (error) {
    return error instanceof HttpError ? { ok: false, status: error.status, code: codeOf(error) } : { ok: false, status: null };
  }
}

/** The problem of a screen for a status. Null is "offline", and a status that is not named is "unknown". */
export function problemOf<const Names extends Record<number, string>>(
  status: number | null, names: Names,
): Names[keyof Names] | "offline" | "unknown" {
  if (status === null) return "offline";
  return (names[status] as Names[keyof Names] | undefined) ?? "unknown";
}
