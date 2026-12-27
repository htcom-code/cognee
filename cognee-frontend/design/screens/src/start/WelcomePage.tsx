import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { Outside } from "../shell/Outside";
import { useAgo } from "../shell/time";
import { AskAgain, FirstTeam, JoinTeams, useStanding, type WaitingProps } from "./parts";
import { Steps } from "./Steps";

/** Before the first page: how far the account is, and what is left until the first dataset. */
export function WelcomePage({ server }: WaitingProps) {
  const t = useTranslations("start");
  const { Link } = useApp();
  const ago = useAgo();
  const state = useStanding(server);
  const { standing } = state;
  const approved = standing?.state === "approved";
  const team = standing?.teams[0];
  const leads = approved && !!standing?.isAdministrator;
  return (
    <Outside {...state.outside}>
      {standing && (
        <div className="mx-auto max-w-2xl">
          <h1 className="pb-8 text-title">{t("wayTitle")}</h1>
          <Steps steps={[
            { id: "up", title: t("steps.signedUp"), is: "done" },
            standing.state === "rejected" ? { id: "ok", title: t("rejectedTitle"), is: "now", body: <AskAgain state={state} standing={standing} /> }
              : { id: "ok", title: approved ? t("steps.approved") : t("waitingTitle"), is: approved ? "done" : "now", note: approved ? undefined : `${t("waitingNote")} ${t("askedAt", { time: ago(standing.askedAt) })}` },
            team ? { id: "team", title: t("readyTitle", { team: team.name }), is: "done" }
              : { id: "team", title: t(leads ? "firstTeamTitle" : approved ? "noTeamTitle" : "steps.team"), note: t(leads ? "firstTeamNote" : standing.openTeams.length === 0 ? "teamOnly" : approved ? "noTeamNote" : "steps.teamNote"), is: approved ? "now" : "next", body: standing.state === "rejected" ? undefined : leads ? <FirstTeam state={state} standing={standing} /> : <JoinTeams state={state} standing={standing} /> },
            { id: "data", title: t("steps.dataset"), note: t("steps.datasetNote"), is: team ? "now" : "next", body: team && <Link href="/home" className={linkButton(true)}>{t("begin")}</Link> },
          ]} />
        </div>
      )}
    </Outside>
  );
}
