import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";

export interface CreatedApiKey {
  id: string;
  /** In full. The server does not return it again. */
  key: string;
}

export type CreateApiKeyResult =
  | { ok: true; key: CreatedApiKey }
  | { ok: false; error: string; status?: number };

export default async function createApiKey(options: { name?: string } = {}): Promise<CreateApiKeyResult> {
  try {
    const response = await localFetch("/v1/auth/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: options.name }),
    });
    return { ok: true, key: await response.json() };
  } catch (error) {
    if (error instanceof HttpError) return { ok: false, error: error.message, status: error.status };
    throw error;
  }
}
