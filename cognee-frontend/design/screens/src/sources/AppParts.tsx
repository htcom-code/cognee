import { Button, cn, Input, Loading, Notice, Textarea } from "@cognee-ui/core";
import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { CopyField, Field } from "../connections/parts";
import { ChangedLine } from "../login-settings/parts";
import { useAnswer } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { isGoogle } from "./parts";
import { APP_PROBLEMS, type AppField, type AppProblem, type AppValue, type SourceApp, type SourceProblem, type Sources, type SourceService, type SourcesServer } from "./types";

/** Whose app it is. The services of Google have one together. */
export const makerOf = ({ id, name }: { id: string; name: string }) => isGoogle(id) ? "Google" : name;

/** This service and those that start and stop with it. */
export function useTogether() {
  const format = useFormatter();
  return (service: SourceService, app: SourceApp) => format.list([service, ...app.sharedWith].map(({ name }) => name));
}

export function Problem({ problem, name, action }: { problem: AppProblem; name: string; action?: ReactNode }) {
  const t = useTranslations("sources"), own = APP_PROBLEMS.find((one) => one === problem);
  return <Notice tone="danger" action={action}>{own ? t(`app.problems.${own}`, { name }) : t(`problems.${problem as SourceProblem}`)}</Notice>;
}

/** The app of one service, once it is there. */
export function WithApp({ server, service, children }: { server: SourcesServer; service: SourceService; children: (app: SourceApp) => ReactNode }) {
  const t = useTranslations("sources"), { answer, retry } = useAnswer(() => server.app(service.id), `app ${service.id}`);
  if (!answer) return <Loading>{t("loading")}</Loading>;
  return answer.ok ? children(answer.value) : <Problem problem={answer.problem} name={makerOf(service)} action={<Button onClick={retry}>{t("retry")}</Button>} />;
}

const BLAMED: Partial<Record<AppProblem, AppValue[]>> = { wrongClient: ["clientId"], wrongSecret: ["secret"], wrongValues: ["clientId", "secret"], wrongKey: ["appNumber", "appName", "privateKey"] };

/** The app works without them. */
const OPTIONAL: AppValue[] = ["signingSecret"];
const HIDDEN: AppValue[] = ["secret", "signingSecret"];

/** What is written for the app and not saved yet. A failed save keeps it. */
export function useAppForm(server: SourcesServer, service: SourceService, app: SourceApp) {
  const start = Object.fromEntries(app.fields.map(({ id, value }) => [id, value ?? ""])) as Partial<Record<AppValue, string>>;
  const [values, setValues] = useState(start), [busy, setBusy] = useState(false), [problem, setProblem] = useState<AppProblem | null>(null);
  const change = Object.fromEntries(Object.entries(values).map(([id, value]) => [id, value.trim()]).filter(([id, value]) => value !== "" && value !== start[id as AppValue])) as Partial<Record<AppValue, string>>;
  return {
    fields: app.fields, values, busy, problem, blamed: (problem && BLAMED[problem]) ?? [],
    write: (id: AppValue, value: string) => { setProblem(null); setValues((all) => ({ ...all, [id]: value })); },
    isChanged: Object.keys(change).length > 0,
    isComplete: app.returnAddresses.length > 0 && app.fields.every(({ id, value, isSet }) => OPTIONAL.includes(id) || values[id]?.trim() || (value === null && isSet)),
    async save(done: (now: Sources) => void) {
      setBusy(true); setProblem(null);
      const said = await server.saveApp(service.id, change);
      setBusy(false);
      if (said.ok) done(said.value); else setProblem(said.problem);
    },
  };
}
export type AppForm = ReturnType<typeof useAppForm>;

function ValueInput({ field: { id, isSet }, form, name }: { field: AppField; form: AppForm; name: string }) {
  const t = useTranslations("sources.app"), note = id === "clientId" || id === "secret" ? undefined : t(`fieldNotes.${id}`);
  const rest = { value: form.values[id] ?? "", "aria-invalid": form.blamed.includes(id), autoComplete: "off", spellCheck: false };
  return (
    <div className={cn((id === "privateKey" || id === "signingSecret") && "sm:col-span-2")}>
      <Field label={t(`fields.${id}`)} note={note}>
        {(own) => id === "privateKey" ? <Textarea id={own} className="font-mono" placeholder={isSet ? t("kept") : "-----BEGIN RSA PRIVATE KEY-----"} {...rest} onChange={(event) => form.write(id, event.target.value)} />
          : <Input id={own} name={`${name} ${id}`} inputMode={id === "appNumber" ? "numeric" : undefined} type={HIDDEN.includes(id) ? "password" : "text"} placeholder={HIDDEN.includes(id) && isSet ? t("kept") : undefined} {...rest} autoComplete={HIDDEN.includes(id) ? "new-password" : "off"} onChange={(event) => form.write(id, event.target.value)} />}
      </Field>
    </div>
  );
}

export function AppFields({ form, name }: { form: AppForm; name: string }) {
  return <div className="grid gap-4 sm:grid-cols-2">{form.fields.map((field) => <ValueInput key={field.id} field={field} form={form} name={name} />)}</div>;
}

/** Slack has two: people also sign in there to link their own account. */
const USES = ["slack", "slack_member"] as const;

export function ReturnAddresses({ app: { returnAddresses, sharedWith }, service }: { app: SourceApp; service: SourceService }) {
  const t = useTranslations("sources.app"), count = returnAddresses.length, name = makerOf(service);
  // On a phone only their beginning is seen, and that is the same for all.
  const whose = (address: string, index: number) => {
    const parts = address.split("/"), use = USES.find((one) => parts.includes(one));
    return use ? t(`addressUses.${use}`) : [service, ...sharedWith].find(({ id }) => parts.includes(id))?.name ?? String(index + 1);
  };
  if (count === 0) return null;
  return (
    <div className="grid gap-1.5">
      <p className="text-control font-semibold">{t("address")}</p><p className="text-caption text-muted">{t("addressNote", { name, count })}</p>
      {count === 1 ? <CopyField value={returnAddresses[0]} label={t("address")} />
        : returnAddresses.map((one, index) => <div key={one} className="grid gap-1"><p className="text-control">{whose(one, index)}</p><CopyField value={one} label={t("addressOf", { name: whose(one, index) })} /></div>)}
    </div>
  );
}

export function OpenService({ app, name }: { app: SourceApp; name: string }) {
  const t = useTranslations("sources.app");
  return <a href={app.consoleHref} target="_blank" rel="noreferrer" className={cn(linkButton(false), "gap-2 justify-self-start")}><ExternalLink aria-hidden className="size-4" />{t("open", { name })}</a>;
}

const HINTS = ["google", "slack", "notion", "github", "dropbox", "linear"] as const;

/** What to do at the service. One that was added to the server later has no hint. */
export function MakeApp({ app, service }: { app: SourceApp; service: SourceService }) {
  const t = useTranslations("sources.app"), name = makerOf(service), known = isGoogle(service.id) ? "google" : HINTS.find((one) => one === service.id);
  return <div className="grid gap-4"><div className="grid gap-1"><p className="text-body">{t("make", { name, count: app.returnAddresses.length })}</p>{known && <p className="max-w-prose text-control text-muted">{t(`hints.${known}`)}</p>}</div><OpenService app={app} name={name} /><ReturnAddresses app={app} service={service} /></div>;
}

interface EditorProps { server: SourcesServer; service: SourceService; /** How many accounts are connected through the app, of all services that use it. */ accounts: (app: SourceApp) => number; onSaved: (now: Sources) => void; onStopped: (now: Sources, names: string) => void }

/** The values of an app that is used, and the end of it. */
export function AppEditor({ server, service, app, accounts, onSaved, onStopped }: EditorProps & { app: SourceApp }) {
  const t = useTranslations("sources"), form = useAppForm(server, service, app), names = useTogether()(service, app), name = makerOf(service), count = accounts(app);
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  async function stop() {
    setBusy(true); setProblem(null);
    const said = await server.stopApp(service.id);
    if (said.ok) return onStopped(said.value, names);
    setBusy(false); setProblem(said.problem);
  }
  if (asking) return (
    <div role="group" aria-label={t("app.stopNamed", { name: names })} className="grid gap-3 rounded-card bg-sunken p-4 text-control">
      <p className="font-semibold">{t("app.stopNamed", { name: names })}</p>
      <p>{t("app.stopNote", { name: names, count })} {t("app.stopStays")}</p><p>{t("app.stopValues", { name: names })}</p>
      {problem && <Problem problem={problem} name={name} />}
      <div className="flex flex-wrap gap-2"><Button onClick={() => setAsking(false)}>{t("app.keepOn")}</Button><Button variant="danger" busy={busy} onClick={() => void stop()}>{t("app.stop")}</Button></div>
    </div>
  );
  const told = app.returnAddresses.length === 0 ? "noAddress" : form.problem;
  return (
    <div className="grid gap-5">
      <div className="grid gap-2 text-control"><p className="text-muted">{t("app.note", { name: names })}</p>{app.sharedWith.length > 0 && <p className="font-semibold">{t("app.sharedNote", { count: app.sharedWith.length + 1 })}</p>}</div>
      {told && <Problem problem={told} name={name} />}
      <div className="grid gap-4"><AppFields form={form} name={name} /><p className="text-caption text-muted">{t("app.otherApp")}</p></div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Button variant="primary" busy={form.busy} disabled={!form.isChanged || !form.isComplete} onClick={() => void form.save(onSaved)}>{t("save")}</Button><OpenService app={app} name={name} /><ChangedLine changed={app.changed} /></div>
      <ReturnAddresses app={app} service={service} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4"><p className="min-w-0 flex-1 basis-60 text-control text-muted">{t("app.stopNote", { name: names, count })}</p><Button onClick={() => setAsking(true)}>{t("app.stop")}…</Button></div>
    </div>
  );
}
