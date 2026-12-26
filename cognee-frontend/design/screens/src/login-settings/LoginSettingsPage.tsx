import { Badge, Button, cn, Loading, Notice, ProviderLogo } from "@cognee-ui/core";
import { Check, ExternalLink } from "lucide-react";
import { useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { AllowedSection, CallbackAddress, ChangedLine, CheckButton, ClientFields, EmailSection, isReady, OrganizationField, SaveProblem, SourceLine, StateBadge, Switches, useProviderForm, useSave, type LoginListProps, type Provider } from "./parts";
import type { LoginSettings, LoginSettingsServer } from "./types";

const STEPS = ["register", "client", "who", "check"] as const;

/** Where each value comes from, without the fields. */
function Sources({ provider }: { provider: Provider }) {
  const t = useTranslations("login");
  const all = [{ name: "clientId" as const, from: provider.clientId }, { name: "secret" as const, from: provider.secret }, ...(provider.organization ? [{ name: "organization" as const, from: provider.organization }] : [])];
  return <dl className="grid gap-3 sm:grid-cols-2">{all.map(({ name, from }) => <div key={name}><dt className="text-control font-semibold">{t(name)}</dt><dd><SourceLine {...from} /></dd></div>)}</dl>;
}

/** One step after the other. The client is saved and turned on together, after the check has worked. The allowed addresses count for every way in, so they are saved on their own. */
function Guide({ provider, onClose, ...rest }: { provider: Provider; onClose: () => void } & LoginListProps) {
  const t = useTranslations("login");
  const form = useProviderForm(provider);
  const [at, setAt] = useState(0);
  const [works, setWorks] = useState(false);
  const { busy, problem, run } = useSave();
  const step = STEPS[at];
  return (
    <div className="grid gap-5 rounded-card border border-line-strong bg-surface p-5">
      <div className="flex flex-wrap items-center gap-3"><h2 className="flex flex-1 items-center gap-2 text-heading"><ProviderLogo provider={provider.id} />{t("setUpNamed", { provider: provider.name })}</h2><Button variant="ghost" onClick={onClose}>{t("cancel")}</Button></div>
      <ol className="flex flex-wrap gap-x-5 gap-y-2">
        {STEPS.map((one, index) => <li key={one} aria-current={index === at ? "step" : undefined} className={cn("flex items-center gap-2 text-control", index === at ? "font-semibold" : "text-muted")}><span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-caption", index < at ? "bg-success-soft text-success" : index === at ? "bg-primary text-on-primary" : "border border-line-strong")}>{index < at ? <Check className="size-3.5" /> : index + 1}</span>{t(`steps.${one}`)}</li>)}
      </ol>
      {step === "register" && <div className="grid gap-4"><p className="text-body">{t("registerNote", { provider: provider.name })}</p><a href={provider.consoleHref} target="_blank" rel="noreferrer" className={`${linkButton(false)} gap-2 justify-self-start`}><ExternalLink aria-hidden className="size-4" />{t("openConsole", { provider: provider.name })}</a><CallbackAddress settings={rest.settings} provider={provider} /></div>}
      {step === "client" && <div className="grid gap-4"><p className="text-body">{t("clientNote", { provider: provider.name })}</p><ClientFields provider={provider} form={form} /></div>}
      {step === "who" && <div className="grid gap-5"><OrganizationField provider={provider} form={form} /><AllowedSection {...rest} /></div>}
      {step === "check" && <div className="grid gap-4"><p className="text-body">{t("checkNote", { provider: provider.name })}</p><CheckButton provider={provider} server={rest.server} form={form} onResult={(result) => setWorks(result === "works")} /><SaveProblem problem={problem} /></div>}
      <div className="flex justify-between gap-2 border-t border-line pt-4">
        <Button disabled={at === 0} onClick={() => setAt(at - 1)}>{t("back")}</Button>
        {step === "check" ? <Button variant="primary" busy={busy} disabled={!works} onClick={() => void run(() => rest.server.saveProvider(provider.id, { ...form.change, on: true }), (value) => { rest.onChanged(value); onClose(); })}>{t("saveAndOn")}</Button>
          : <Button variant="primary" disabled={step === "client" && !form.isComplete} onClick={() => { setWorks(false); setAt(at + 1); }}>{t("next")}</Button>}
      </div>
    </div>
  );
}

/** What is on at a glance, and setting one up step by step. */
function ListAndGuide(props: LoginListProps) {
  const t = useTranslations("login");
  const { settings } = props, { signUp } = settings.email;
  const [guide, setGuide] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const provider = settings.providers.find(({ id }) => id === guide);
  if (provider) return <Guide key={provider.id} provider={provider} {...props} onClose={() => setGuide(null)} />;
  const row = (id: string, name: string, badge: ReactNode, summary: string, action: ReactNode, body: ReactNode) => (
    <li key={id} className="grid gap-4 p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3"><div className="min-w-0 flex-1 basis-60"><h2 className="flex flex-wrap items-center gap-2 text-control font-semibold"><ProviderLogo provider={id} />{name}{badge}</h2><p className="break-words text-control text-muted">{summary}</p></div>{action}</div>
      {open === id && <div className="border-t border-line pt-4">{body}</div>}
    </li>
  );
  const toggle = (id: string, name: string) => <Button aria-expanded={open === id} aria-label={t(open === id ? "closeNamed" : "changeNamed", { name })} onClick={() => setOpen(open === id ? null : id)}>{t(open === id ? "close" : "change")}</Button>;
  const { value: allowed } = settings.allowed;
  return (
    <ul aria-label={t("title")} className="divide-y divide-line rounded-card border border-line bg-surface">
      {settings.providers.map((one) => row(one.id, one.name, <StateBadge on={one.on} ready={isReady(one)} />, isReady(one) ? t("clientIs", { id: one.clientId.value }) : t("notSetUpNote", { provider: one.name }),
        isReady(one) ? toggle(one.id, one.name) : <Button variant="primary" aria-label={t("setUpNamed", { provider: one.name })} onClick={() => setGuide(one.id)}>{t("setUp")}</Button>,
        <div className="grid gap-4"><Sources provider={one} /><Switches provider={one} {...props} /><Button className="justify-self-start" onClick={() => setGuide(one.id)}>{t("setUpAgain")}</Button><ChangedLine changed={one.changed} /></div>))}
      {row("email", t("emailTitle"), <Badge tone={signUp.value ? "success" : "plain"}>{t(signUp.value ? "signUpOn" : "signUpOff")}</Badge>, t("passwordAccounts", { count: settings.email.passwordAccounts }), toggle("email", t("emailTitle")), <EmailSection {...props} />)}
      {row("who", t("whoTitle"), null, allowed.length > 0 ? allowed.join(", ") : t("everybodyShort"), toggle("who", t("whoTitle")), <AllowedSection {...props} />)}
    </ul>
  );
}

/** For administrators of the server. */
export function LoginSettingsPage({ server, List = ListAndGuide }: { server: LoginSettingsServer; /** Another way to show the settings. */ List?: ComponentType<LoginListProps> }) {
  const t = useTranslations("login");
  const { answer, retry, show } = useAnswer(() => server.load(), "login");
  const [saved, setSaved] = useState(false);
  const changed = (value: LoginSettings) => { show({ ok: true, value }); setSaved(true); };
  return (
    <div className="mx-auto grid max-w-4xl gap-5">
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-body text-muted">{t("note")}</p></div>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem}`)}</Notice>}
      {saved && <Notice tone="success">{t("saved")}</Notice>}
      {answer?.ok && <List settings={answer.value} server={server} onChanged={changed} />}
    </div>
  );
}
