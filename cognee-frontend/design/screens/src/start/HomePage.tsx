import { cn } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { useHomeSteps } from "./home-steps";
import { HomeFailed, SharedList, TeamLine, useHome, type HomeProps } from "./parts";
import { Steps } from "./Steps";

/** The first page of a member. It goes on with the steps until all of them are done. */
export function HomePage(props: HomeProps) {
  const t = useTranslations("start");
  const { home, failed, retry } = useHome(props), { now, steps } = useHomeSteps(home);
  if (!home) return <HomeFailed failed={failed} retry={retry} />;
  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <div><h1 className="text-title">{now ? t("homeTitle", { team: home.team.name }) : home.team.name}</h1><TeamLine home={home} /></div>
      <div className={cn("grid items-start gap-6", now && "lg:grid-cols-2")}>
        {now && <section aria-label={t("wayTitle")} className="rounded-card border border-line bg-surface px-5 pt-5"><Steps steps={steps} /></section>}
        <SharedList home={home} />
      </div>
    </div>
  );
}
