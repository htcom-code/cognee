import { withBasePath } from "@/utils/withBasePath";

export default async function addUserToTenant(email: string, tenantId: string): Promise<void> {
  const params = new URLSearchParams({ email, tenant_id: tenantId });
  await fetch(withBasePath(`/api/tenants/users?${params}`), { method: "POST" });
}
