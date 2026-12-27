import { useTranslations } from "use-intl";
import { useApp } from "./context";

/** `owner` is an address. It is shown where another team has the same name, and nowhere else. */
export interface NamedTeam { id: string; name: string; owner?: string }

const same = (name: string) => name.trim().toLowerCase();

/** The owner of each team whose name another one of them has too. A team may be there more than once. */
export function ownersToTell(all: NamedTeam[]): Map<string, string> {
  const teams = [...new Map([...all].sort((a, b) => Number(!!a.owner) - Number(!!b.owner)).map((one) => [one.id, one])).values()];
  const count = new Map<string, number>();
  for (const { name } of teams) count.set(same(name), (count.get(same(name)) ?? 0) + 1);
  return new Map(teams.flatMap(({ id, name, owner }) => (owner && count.get(same(name))! > 1 ? [[id, owner] as const] : [])));
}

/** How a team is called among these and the own ones, so that two with the same name are told apart. */
export function useTeamNames(teams: NamedTeam[]) {
  const t = useTranslations("shell"), own = useApp().teams, owners = ownersToTell([...own, ...teams]);
  return ({ id, name }: { id: string; name: string }) => (owners.has(id) ? t("teamOf", { name, owner: owners.get(id)! }) : name);
}
