import type { AppContext } from "@cognee-ui/screens";

type NamedTeam = AppContext["teams"][number];
/** `owner` is the address of who owns the team, and missing or null when that is not told. */
export interface NamedTeamBody { id: string; name: string; owner?: string | null }

export const toNamedTeam = ({ id, name, owner }: NamedTeamBody): NamedTeam => ({ id, name, ...(owner && { owner }) });
