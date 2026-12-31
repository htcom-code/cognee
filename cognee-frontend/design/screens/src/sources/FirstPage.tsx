import { Button, cn, Loading } from "@cognee-ui/core";
import { ArrowLeft, Check } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { AppFields, MakeApp, makerOf, Problem, ReturnAddresses, useAppForm, useTogether, WithApp } from "./AppParts";
import { SourceMark } from "./parts";
import type { SourceApp, SourceProblem, Sources, SourceService, SourcesServer } from "./types";

interface Props {
  server: SourcesServer;
  service: SourceService;
  /** False for who may only read in the team: the values are the server's, but an account there is not for them. */
  maySignIn: boolean;
  /** The values are saved, and the person signs in there now. */
  onLeaving: (now: Sources) => void;
  /** The values are saved, and that is all. */
  onSaved: (now: Sources, names: string) => void;
}

const STEPS = ["make", "values", "signIn"] as const;

/** Asks once for the values of the app, saves them, and goes on to the service in the same go. */
function Steps({ server, service, app, maySignIn, onLeaving, onSaved }: Props & { app: SourceApp }) {
  const t = useTranslations("sources"), login = useTranslations("login"), form = useAppForm(server, service, app), names = useTogether()(service, app), name = makerOf(service);
  const [ready, setReady] = useState(false), [stage, setStage] = useState<"values" | "leaving" | SourceProblem>("values"), at = stage !== "values" ? 2 : ready ? 1 : 0;
  async function leave() { setStage("leaving"); const said = await server.connect(service.id); if (!said.ok) setStage(said.problem); }
  const saveAndGo = () => form.save((now) => { onLeaving(now); void leave(); });
  if (app.returnAddresses.length === 0) return <Problem problem="noAddress" name={name} />;
  return (
    <div className="grid gap-5 rounded-card border border-line-strong bg-surface p-5">
      <ol className="flex flex-wrap gap-x-5 gap-y-2">
        {STEPS.filter((one) => maySignIn || one !== "signIn").map((one, index) => <li key={one} aria-current={index === at ? "step" : undefined} className={cn("flex items-center gap-2 text-control", index === at ? "font-semibold" : "text-muted")}><span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-caption", index < at ? "bg-success-soft text-success" : index === at ? "bg-primary text-on-primary" : "border border-line-strong")}>{index < at ? <Check className="size-3.5" /> : index + 1}</span>{t(`app.steps.${one}`)}</li>)}
      </ol>
      {at === 0 && <MakeApp app={app} service={service} />}
      {at === 1 && (
        <div className="grid gap-4">
          <p className="text-body">{t("app.values", { name })}</p>
          {form.problem && <Problem problem={form.problem} name={name} />}
          {form.problem === "wrongAddress" && <ReturnAddresses app={app} service={service} />}
          <AppFields form={form} name={name} />
        </div>
      )}
      {at === 2 ? stage === "leaving" || stage === "values" ? <Loading>{t("app.leaving", { name })}</Loading>
        : <div className="grid gap-3"><p className="text-body">{t("app.notLeft")}</p><Problem problem={stage} name={name} action={<Button onClick={() => void leave()}>{t("retry")}</Button>} /></div> : (
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          {at === 0 ? <Button variant="primary" onClick={() => setReady(true)}>{login("next")}</Button> : (
            <>
              <Button className="mr-auto" onClick={() => setReady(false)}>{login("back")}</Button>
              <Button variant={maySignIn ? "secondary" : "primary"} busy={!maySignIn && form.busy} disabled={!form.isComplete || form.busy} onClick={() => void form.save((now) => onSaved(now, names))}>{t("app.saveOnly")}</Button>
              {maySignIn && <Button variant="primary" busy={form.busy} disabled={!form.isComplete} onClick={() => void saveAndGo()}>{t("app.saveAndGo")}</Button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The first connection of a service on this server, one step after the other, as the settings of the sign-in do it. */
export function FirstPage(props: Props) {
  const { service, maySignIn } = props, { name } = service, t = useTranslations("sources"), { Link } = useApp(), together = useTogether();
  return (
    <article className="mx-auto grid max-w-3xl gap-5">
      <Link href="/sources" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
      <header className="flex items-start gap-3"><SourceMark provider={service} /><div className="min-w-0 flex-1"><h1 className="text-title">{t(maySignIn ? "connectNamed" : "app.prepareNamed", { name })}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("app.firstNote", { name })}</p></div></header>
      <WithApp server={props.server} service={service}>{(app) => <>{app.sharedWith.length > 0 && <p className="text-control">{t("app.sharedFirst", { name: makerOf(service), names: together(service, app) })}</p>}<Steps {...props} app={app} /></>}</WithApp>
    </article>
  );
}
