import { Avatar, Badge, Button, Loading, Notice, Popover } from "@cognee-ui/core";
import { Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { Dataset } from "../datasets/types";
import { GrantRow } from "../share/parts";
import type { DatasetLevel, DatasetSharing, ShareServer } from "../share/types";
import { useSharing } from "../share/useSharing";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";

const LINE = "flex min-w-0 items-center gap-3 py-2.5";
/** Null is a set of permissions that is none of the levels. */
function Level({ level, owner }: { level: DatasetLevel | null; owner?: boolean }) {
  const t = useTranslations("share");
  return <span className="shrink-0 text-control text-muted">{owner ? t("owner") : level ? t(`levels.${level}`) : t("otherLevel")}</span>;
}

/** Everybody who can see it. It is changed only at the dataset. */
function Everybody({ sharing: { team, roles, grants } }: { sharing: DatasetSharing }) {
  const t = useTranslations("share");
  const group = (id: string, name: string, note: string, level: DatasetLevel | null) => <li key={id} className={LINE}><Avatar kind="team" name={name} /><span className="min-w-0 flex-1"><span className="block break-words text-control font-medium">{name}</span><span className="block text-caption text-muted">{note}</span></span><Level level={level} /></li>;
  return (
    <ul className="divide-y divide-line">
      {team?.level && group("team", t("wholeTeam", { team: team.name }), t("wholeTeamNote", { count: team.memberCount }), team.level)}
      {roles.map(({ id, name, memberCount, level }) => group(id, name, t("roleNote", { count: memberCount }), level))}
      {grants.map((one) => <GrantRow key={one.principal.id} grant={one}><Level level={one.level} owner={one.isOwner} /></GrantRow>)}
    </ul>
  );
}

function Shared({ server, id }: { server: ShareServer; id: string }) {
  const t = useTranslations("graph.people"), s = useTranslations("share"), { Link } = useApp(), { sharing, loadProblem, retry } = useSharing(server, id, () => {});
  if (loadProblem) return <Notice tone="danger" action={loadProblem !== "gone" && loadProblem !== "notAllowed" && <Button onClick={retry}>{s("retry")}</Button>}>{t(`problems.${loadProblem}`)}</Notice>;
  if (!sharing) return <Loading>{s("loading")}</Loading>;
  return <><Everybody sharing={sharing} /><Link href={`/datasets/${id}`} className={`${linkButton(false)} justify-self-start`}>{t("change")}</Link></>;
}

/** To somebody who may not share it the server tells only whose it is, and what they may do themselves. */
function OnlyOwner({ dataset: { owner, level } }: { dataset: Dataset }) {
  const t = useTranslations("graph.people"), s = useTranslations("share"), { account } = useApp();
  const line = (email: string, right: ReactNode, you?: boolean) => <li className={LINE}><Avatar kind="person" name={email} /><span className="min-w-0 flex-1 break-words text-control font-medium">{email}{you && <> <Badge>{s("you")}</Badge></>}</span>{right}</li>;
  return <><ul className="divide-y divide-line">{line(owner.email, <Level level={null} owner />, owner.isYou)}{!owner.isYou && line(account.email, <Level level={level} />, true)}</ul><p className="text-control text-muted">{t("onlyOwner")}</p></>;
}

/** Who can see this graph, at a button. The graph stays as it is. */
export function People({ server, dataset }: { server: ShareServer; dataset: Dataset }) {
  const t = useTranslations("graph.people"), [open, setOpen] = useState(false);
  return (
    <Popover wide label={t("title")} open={open} onOpenChange={setOpen} button={<Button><Users aria-hidden className="size-4" />{t("button")}</Button>}>
      <div className="grid gap-2 p-3"><h2 className="text-control font-semibold">{t("title")}</h2>{dataset.mayShare ? <Shared server={server} id={dataset.id} /> : <OnlyOwner dataset={dataset} />}</div>
    </Popover>
  );
}
