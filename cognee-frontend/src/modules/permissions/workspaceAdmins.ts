import { isRecord } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

/** What the signed-in user may do in the tenant (the owner holds everything). */
export async function getMyCapabilities(tenantId: string, instance: CogneeInstance): Promise<string[]> {
  const response = await instance.fetch(`/v1/permissions/tenants/${tenantId}/capabilities/me`);
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.capabilities)) return [];
  return body.capabilities.filter((entry): entry is string => typeof entry === "string");
}
