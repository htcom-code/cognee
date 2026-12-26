import { cn } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { HomeFailed, SharedList, TeamLine, useHome, type HomeProps } from "./parts";
import { Steps } from "./Steps";

/** The first page of a member. It goes on with the steps until all of them are done. */
export function HomePage(props: HomeProps) {
  const t = useTranslations("start");
  const { Link } = useApp();
  const { home, failed, retry } = useHome(props);
  if (!home) return <HomeFailed failed={failed} retry={retry} />;
  const reads = home.level === "read", has = home.datasets.length > 0;
  const now = !has ? "data" : !home.hasAsked ? "ask" : !home.hasConnected ? "tool" : null;
  const is = (id: string, done: boolean) => (done ? "done" as const : now === id ? "now" as const : "next" as const);
  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <div><h1 className="text-title">{now ? t("homeTitle", { team: home.team.name }) : home.team.name}</h1><TeamLine home={home} /></div>
      <div className={cn("grid items-start gap-6", now && "lg:grid-cols-2")}>
        {now && (
          <section aria-label={t("wayTitle")} className="rounded-card border border-line bg-surface px-5 pt-5">
            <Steps steps={[
              { id: "data", title: t(has ? "steps.datasetDone" : reads ? "next.request" : "next.create"), note: has ? undefined : t(reads ? "next.requestNote" : "next.createNote"), is: is("data", has), body: !has && <Link href="/datasets" className={linkButton(true)}>{t(reads ? "next.requestDo" : "next.createDo")}</Link> },
              { id: "ask", title: t("next.search"), note: t("next.searchNote"), is: is("ask", home.hasAsked), body: now === "ask" && <Link href="/search" className={linkButton(true)}>{t("next.searchDo")}</Link> },
              { id: "tool", title: t("next.connect"), note: t("next.connectNote"), is: is("tool", home.hasConnected), body: now === "tool" && <Link href="/connections" className={linkButton(true)}>{t("next.connectDo")}</Link> },
            ]} />
          </section>
        )}
        <SharedList home={home} />
      </div>
    </div>
  );
}
