import { Avatar, Badge, Button, cn, Loading, Notice, Select } from "@cognee-ui/core";
import { UserPlus } from "lucide-react";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { RemoveMember } from "./RemoveMember";
import { TeamAgents } from "./TeamAgents";
import type { MemberLevel } from "../members/types";
import { useAnswer, useApp } from "../shell/context";
import { useFresh } from "../shell/time";
import { MemberToolsButton, type MemberToolsProps } from "../team-settings/limits";
import type { Member, TeamAnswer, TeamDatasetRow, TeamMembers, TeamProblem, TeamServer } from "./types";

export const TEAM_TABS = ["members", "datasets", "requests", "notifications", "record", "settings"] as const;
export type TeamTab = (typeof TEAM_TABS)[number];

interface TeamPageProps {
  server: TeamServer;
  teamId: string;
  /** From the address. */
  tab: TeamTab;
  renderAdd: (onClose: () => void) => ReactNode;
  renderShare: (dataset: { id: string; name: string }, onClose: () => void) => ReactNode;
  /** What people ask this team for. The tab is there for those who decide it. */
  renderRequests: (onDecided: () => void) => ReactNode;
  /** How the team is told of things, for those who manage it. Without it there is no such tab. */
  renderNotifications?: () => ReactNode;
  /** What was done in the team, for those who manage it. Without it there is no such tab. */
  renderRecord?: () => ReactNode;
  /** What holds for the whole team, for those who manage it. Without it there is no such tab. */
  renderSettings?: () => ReactNode;
  /** Another way to set what the AI tools of a member may do. */
  MemberTools?: ComponentType<MemberToolsProps>;
}

export function TeamPage({ server, teamId, tab, renderAdd, renderShare, renderRequests, renderNotifications, renderRecord, renderSettings, MemberTools }: TeamPageProps) {
  const t = useTranslations("team");
  const { Link, go } = useApp();
  const { answer, retry, refresh, look } = useAnswer(() => server.members(teamId), teamId);
  useFresh(look);
  const [adding, setAdding] = useState(false);
  const manages = !!answer?.ok && answer.value.mayManage, waiting = answer?.ok ? answer.value.waitingRequests ?? 0 : 0;
  const tabs = TEAM_TABS.filter((one) => one === "members" || one === "datasets" || (manages && (one === "requests" || !!{ record: renderRecord, notifications: renderNotifications, settings: renderSettings }[one])));
  // An address, or the tab of a team worked in before, may name one that is not there for this person.
  const missing = !!answer?.ok && !tabs.includes(tab);
  useEffect(() => { if (missing) go("/team/members", "replace"); }, [missing]);
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-4 flex min-h-11 flex-wrap items-center gap-3">
        <h1 className="flex-1 text-title">{answer?.ok ? answer.value.team.name : t("title")}</h1>
        {answer?.ok && answer.value.mayManage && <Button variant="primary" onClick={() => setAdding(true)}><UserPlus aria-hidden className="size-4" />{t("add")}</Button>}
      </div>
      <nav aria-label={t("title")} className="mb-5 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((one) => (
          <Link key={one} href={`/team/${one}`} aria-current={one === tab ? "page" : undefined}
            className={cn("-mb-px flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-control", one === tab ? "border-primary font-semibold" : "border-transparent text-muted")}>{t(`tabs.${one}`)}{one === "requests" && waiting > 0 && <span className="ml-2"><Badge tone="selected"><span aria-hidden>{waiting}</span><span className="sr-only">{t("waitingRequests", { count: waiting })}</span></Badge></span>}</Link>
        ))}
      </nav>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Failed problem={answer.problem} retry={retry} />}
      {answer?.ok && tab === "members" && <Members server={server} data={answer.value} refresh={refresh} MemberTools={MemberTools} />}
      {tab === "datasets" && <Datasets server={server} teamId={teamId} renderShare={renderShare} />}
      {answer?.ok && answer.value.mayManage && tab === "requests" && renderRequests(look)}
      {answer?.ok && answer.value.mayManage && tab === "notifications" && renderNotifications?.()}
      {answer?.ok && answer.value.mayManage && tab === "record" && renderRecord?.()}
      {manages && tab === "settings" && renderSettings?.()}
      {adding && renderAdd(() => { setAdding(false); refresh(); })}
    </div>
  );
}

function Failed({ problem, retry }: { problem: TeamProblem; retry: () => void }) {
  const t = useTranslations("team");
  const tLoad = useTranslations("loadProblems");
  return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{tLoad(problem === "ownsDatasets" ? "unknown" : problem)}</Notice>;
}

function Members({ server, data, refresh, MemberTools = MemberToolsButton }: { server: TeamServer; data: TeamMembers; refresh: () => void } & Pick<TeamPageProps, "MemberTools">) {
  const t = useTranslations("team"), settings = useTranslations("teamSettings");
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<TeamProblem | "saved" | null>(null);

  async function change(ask: () => Promise<TeamAnswer<null>>) {
    if (busy) return;
    setBusy(true);
    setTold(null);
    const answer = await ask();
    setBusy(false);
    setRemoving(null);
    setTold(answer.ok ? "saved" : answer.problem);
    refresh();
  }

  const levels = (member: Member) => (["read", "write", "admin"] as const).filter((level) => level !== "admin" || (data.mayMakeAdmins && !member.isSystem));
  return (
    <div className="grid gap-3">
      {told && <Notice tone={told === "saved" ? "success" : "danger"}>{told === "saved" ? t("saved") : t(`problems.${told}`)}</Notice>}
      <ul aria-label={t("tabs.members")} className="divide-y divide-line rounded-card border border-line bg-surface">
        {data.members.map((member) => {
          const { id, email, name } = member;
          const mayChange = data.mayManage && !member.isOwner && !member.isYou && (member.level !== "admin" || data.mayMakeAdmins);
          const { toolLimit } = member, { setToolLimit } = server, { tools } = data;
          const limits = data.mayManage && tools && setToolLimit && toolLimit !== undefined && ((!member.isOwner && member.level !== "admin") || data.mayMakeAdmins);
          return (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <Avatar kind={member.isSystem ? "system" : "person"} name={name ?? email} />
              <span className="min-w-0 flex-1 basis-40">
                <span className="block break-words text-control font-medium">{name ?? email}{member.isYou && <> <Badge>{t("you")}</Badge></>}</span>
                {(name || member.isSystem) && <span className="block break-words text-caption text-muted">{member.isSystem ? t("system") : email}</span>}
                {toolLimit && <span className="block text-caption text-muted">{settings("ownLimit", { limit: settings(`limits.${toolLimit}`) })}</span>}
              </span>
              {limits && <span className="max-sm:order-last max-sm:basis-full max-sm:pl-12"><MemberTools member={member} tools={tools} busy={busy} onChange={(limit) => void change(() => setToolLimit(data.team.id, id, limit))} /></span>}
              {mayChange ? (
                <span className="flex items-center gap-1 max-sm:basis-full max-sm:justify-between max-sm:pl-12">
                  <Select<MemberLevel> aria-label={t("levelOf", { name: name ?? email })} value={member.level} disabled={busy}
                    options={levels(member).map((level) => ({ value: level, label: t(`levels.${level}`), note: t(`levelNotes.${level}`) }))}
                    onChange={(level) => void change(() => server.setLevel(data.team.id, id, level))} />
                  <Button variant="ghost" aria-label={t("removeNamed", { name: name ?? email })} onClick={() => setRemoving(id)}>{t("remove")}</Button>
                </span>
              ) : <span className="text-control text-muted">{member.isOwner ? t("owner") : t(`levels.${member.level}`)}</span>}
              {removing === id && (
                <RemoveMember server={server} teamId={data.team.id} member={member} members={data.members} onClose={() => setRemoving(null)} onDone={(problem) => { setRemoving(null); setTold(problem ?? "saved"); refresh(); }} />
              )}
            </li>
          );
        })}
      </ul>
      {data.agents && <TeamAgents agents={data.agents} />}
    </div>
  );
}

function Datasets({ server, teamId, renderShare }: Pick<TeamPageProps, "server" | "teamId" | "renderShare">) {
  const t = useTranslations("team");
  const tLevel = useTranslations("datasets.levels");
  const { answer, retry, refresh } = useAnswer(() => server.datasets(teamId), `datasets ${teamId}`);
  const [sharing, setSharing] = useState<TeamDatasetRow | null>(null);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Failed problem={answer.problem} retry={retry} />;

  const list = (rows: TeamDatasetRow[], label: string) => (
    <ul aria-label={label} className="divide-y divide-line rounded-card border border-line bg-surface">
      {rows.map((dataset) => (
        <li key={dataset.id} className="flex items-center gap-3 px-4 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block break-words text-control font-medium">{dataset.name}</span>
            <span className="block break-words text-caption text-muted">{dataset.owner.isYou ? t("ownerYou") : t("ownerIs", { email: dataset.owner.email })}</span>
          </span>
          {dataset.teamLevel && <Badge tone="selected">{tLevel(dataset.teamLevel)}</Badge>}
          {dataset.mayShare && <Button aria-label={t("shareNamed", { name: dataset.name })} onClick={() => setSharing(dataset)}>{t("share")}</Button>}
        </li>
      ))}
    </ul>
  );
  const shared = answer.value.filter(({ teamLevel }) => teamLevel !== null);
  const others = answer.value.filter(({ teamLevel, mayShare }) => teamLevel === null && mayShare);
  return (
    <div className="grid gap-6">
      <section className="grid gap-2">
        <h2 className="text-heading">{t("sharedWithAll")}</h2>
        {shared.length ? list(shared, t("sharedWithAll")) : <p className="text-control text-muted">{t("nothingShared")}</p>}
      </section>
      {others.length > 0 && <section className="grid gap-2"><h2 className="text-heading">{t("notShared")}</h2>{list(others, t("notShared"))}</section>}
      {sharing && renderShare({ id: sharing.id, name: sharing.name }, () => { setSharing(null); refresh(); })}
    </div>
  );
}
