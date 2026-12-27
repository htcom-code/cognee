import localFetch from "@/modules/instances/localFetch";
import { HttpError, isApiErrorBody } from "@/services/http/errors";

/** `code` is the server's name for the reason, where one status has more than one. `files` are the uploads it refused. */
export type Asked<Body> = { ok: true; body: Body } | { ok: false; status: number | null; code?: string; files?: string[] };

function reasonOf({ body }: HttpError): { code?: string; files?: string[] } {
  if (!isApiErrorBody(body)) return {};
  return {
    ...(typeof body.code === "string" && { code: body.code }),
    ...(Array.isArray(body.files) && { files: body.files.map(String) }),
  };
}

/** A failure of a request is an answer too: its status, or null when nothing came back. */
export async function asked<Body>(request: () => Promise<Body>): Promise<Asked<Body>> {
  try {
    return { ok: true, body: await request() };
  } catch (error) {
    return error instanceof HttpError ? { ok: false, status: error.status, ...reasonOf(error) } : { ok: false, status: null };
  }
}

/** Send a request to the backend, as JSON or as a form. */
export function ask<Body>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Asked<Body>> {
  const asItIs = body === undefined || body instanceof URLSearchParams || body instanceof FormData;
  return asked(async () => {
    const response = await localFetch(path, {
      method,
      headers: asItIs ? undefined : { "Content-Type": "application/json" },
      body: asItIs ? body : JSON.stringify(body),
      signal,
    });
    // 204 has no body to read.
    return (response.status === 204 ? undefined : await response.json()) as Body;
  });
}

/** The problem of a screen for a status. Null is "offline", and a status that is not named is "unknown". */
export function problemOf<const Names extends Record<number, string>>(
  status: number | null, names: Names,
): Names[keyof Names] | "offline" | "unknown" {
  if (status === null) return "offline";
  return (names[status] as Names[keyof Names] | undefined) ?? "unknown";
}
