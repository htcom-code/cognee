import localFetch from "./localFetch";
import type { CogneeInstance } from "./types";

export const localInstance: CogneeInstance = { name: "LocalCognee", instanceId: "local", fetch: localFetch };
