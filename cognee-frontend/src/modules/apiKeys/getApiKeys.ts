import localFetch from "@/modules/instances/localFetch";

/** A key as the server lists it. The key itself is shown only when it is created. */
export interface ApiKey {
  id: string;
  name: string | null;
  /** The first characters of the key, to tell keys apart. */
  label: string | null;
  kind: "personal" | "plugin" | "agent";
  /** The plugin or agent that holds the key. */
  agentName: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
}

/** The person's own keys and those of their plugins and agents. */
export default async function getApiKeys(): Promise<ApiKey[]> {
  return (await localFetch("/v1/auth/api-keys")).json();
}
