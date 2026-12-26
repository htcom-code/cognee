import { Badge, Button, Input, Notice, Textarea } from "@cognee-ui/core";
import { useId, useState, type ComponentProps } from "react";
import { useTranslations } from "use-intl";
import { CopyField } from "../connections/parts";
import { useAgo } from "../shell/time";
import type { Changed, CheckResult, LoginAnswer, LoginProblem, LoginSettings, LoginSettingsServer, ProviderChange, ProviderSettings, Source, Sourced } from "./types";

export interface LoginListProps { settings: LoginSettings; server: LoginSettingsServer; onChanged: (settings: LoginSettings) => void }
export type Provider = ProviderSettings;

/** Runs one thing at a time and keeps what went wrong. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LoginProblem | null>(null);
  async function run<Value>(ask: () => Promise<LoginAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, run };
}

export function SaveProblem({ problem }: { problem: LoginProblem | null }) {
  const t = useTranslations("login.problems");
  return problem && <Notice tone="danger">{t(problem)}</Notice>;
}

export function SourceLine({ source, variable }: { source: Source; variable: string }) {
  const t = useTranslations("login");
  return <p className="break-words text-caption text-muted">{t(`sources.${source}`, { variable })}</p>;
}

export function ChangedLine({ changed }: { changed: Changed | null }) {
  const t = useTranslations("login"), ago = useAgo();
  return changed && <p className="break-words text-caption text-muted">{t("changedBy", { email: changed.byEmail, time: ago(changed.at) })}</p>;
}

export function LabelledInput({ label, from, note, ...rest }: { label: string; from?: Pick<Sourced<unknown>, "source" | "variable">; note?: string } & ComponentProps<"input">) {
  const id = useId();
  return <div className="grid content-start gap-1.5"><label htmlFor={id} className="text-control font-semibold">{label}</label>{note && <p className="text-caption text-muted">{note}</p>}<Input id={id} autoComplete="off" spellCheck={false} {...rest} />{from && <SourceLine {...from} />}</div>;
}

/** What is written for one provider and not saved yet. */
export function useProviderForm(provider: Provider) {
  const [clientId, setClientId] = useState(provider.clientId.value);
  const [secret, setSecret] = useState("");
  const [organization, setOrganization] = useState(provider.organization?.value ?? "");
  const change: ProviderChange = {
    ...(clientId.trim() !== provider.clientId.value ? { clientId: clientId.trim() } : {}), ...(secret ? { secret } : {}),
    ...(provider.organization && organization.trim() !== provider.organization.value ? { organization: organization.trim() } : {}),
  };
  return { clientId, setClientId, secret, setSecret, organization, setOrganization, change, isChanged: Object.keys(change).length > 0, isComplete: clientId.trim() !== "" && (secret !== "" || provider.secret.isSet) };
}
export type ProviderForm = ReturnType<typeof useProviderForm>;

export function CallbackAddress({ settings, provider }: { settings: LoginSettings; provider: Provider }) {
  const t = useTranslations("login");
  return <div className="grid gap-1.5"><p className="text-control font-semibold">{t("callback")}</p><p className="text-caption text-muted">{t("callbackNote", { provider: provider.name })}</p><CopyField value={settings.callback} label={t("callback")} /></div>;
}

export function ClientFields({ provider, form }: { provider: Provider; form: ProviderForm }) {
  const t = useTranslations("login");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <LabelledInput label={t("clientId")} from={provider.clientId} value={form.clientId} onChange={(event) => form.setClientId(event.target.value)} />
      <LabelledInput label={t("secret")} from={provider.secret} type="password" autoComplete="new-password" placeholder={provider.secret.isSet ? t("secretKept") : undefined} value={form.secret} onChange={(event) => form.setSecret(event.target.value)} />
    </div>
  );
}

export function OrganizationField({ provider, form }: { provider: Provider; form: ProviderForm }) {
  const t = useTranslations("login");
  return provider.organization && <LabelledInput label={t("organization")} note={t("organizationNote")} from={provider.organization} value={form.organization} onChange={(event) => form.setOrganization(event.target.value)} />;
}

/** Tries what is written before anybody depends on it. */
export function CheckButton({ provider, server, form, onResult }: { provider: Provider; server: LoginSettingsServer; form: ProviderForm; onResult?: (result: CheckResult) => void }) {
  const t = useTranslations("login");
  const { busy, problem, run } = useSave();
  const [result, setResult] = useState<CheckResult | null>(null);
  return (
    <div className="grid justify-items-start gap-2">
      <Button busy={busy} disabled={!form.isComplete} onClick={() => { setResult(null); void run(() => server.check(provider.id, form.change), (value) => { setResult(value); onResult?.(value); }); }}>{t("check")}</Button>
      <SaveProblem problem={problem} />
      {result && <Notice tone={result === "works" ? "success" : "danger"}>{t(`results.${result}`, { provider: provider.name })}</Notice>}
    </div>
  );
}

export function StateBadge({ on, ready }: { on: boolean; ready: boolean }) {
  const t = useTranslations("login");
  return <Badge tone={on ? "success" : "plain"}>{t(on ? "on" : ready ? "off" : "notSetUp")}</Badge>;
}

export const isReady = ({ clientId, secret }: Provider) => clientId.value !== "" && secret.isSet;

/** Turning the last way off would lock everybody out, so the question says what is left. */
export function OffQuestion({ name, settings, busy, onKeep, onOff }: { name: string; settings: LoginSettings; busy: boolean; onKeep: () => void; onOff: () => void }) {
  const t = useTranslations("login");
  const left = settings.providers.filter((one) => one.on && one.name !== name).map((one) => one.name);
  return (
    <div role="group" aria-label={t("offQuestion", { name })} className="grid gap-3 rounded-card bg-sunken p-4 text-control">
      <p className="font-semibold">{t("offQuestion", { name })}</p>
      <p>{left.length > 0 ? t("offLeft", { names: left.join(", "), count: settings.email.passwordAccounts }) : t("offLast", { count: settings.email.passwordAccounts })}</p>
      <div className="flex flex-wrap gap-2"><Button onClick={onKeep}>{t("keepOn")}</Button><Button variant="danger" busy={busy} onClick={onOff}>{t("turnOff")}</Button></div>
    </div>
  );
}

export function EmailSection({ settings, server, onChanged }: LoginListProps) {
  const t = useTranslations("login");
  const { busy, problem, run } = useSave();
  const { signUp, mailWorks, passwordAccounts, changed } = settings.email;
  return (
    <div className="grid gap-3">
      <p className="text-control text-muted">{t(settings.needsApproval ? "emailNoteApproval" : "emailNote")} {t("passwordAccounts", { count: passwordAccounts })}</p>
      <SaveProblem problem={problem} />
      {!mailWorks && <Notice tone="warning">{t("noMail")}</Notice>}
      <Button className="justify-self-start" variant={signUp.value ? "secondary" : "primary"} busy={busy} disabled={!mailWorks && !signUp.value} onClick={() => void run(() => server.saveSignUp(!signUp.value), onChanged)}>{t(signUp.value ? "closeSignUp" : "openSignUp")}</Button>
      <SourceLine source={signUp.source} variable={signUp.variable} /><ChangedLine changed={changed} />
    </div>
  );
}

const lines = (text: string) => [...new Set(text.split(/[\s,]+/).map((one) => one.trim().toLowerCase()).filter(Boolean))];

export function AllowedSection({ settings, server, onChanged }: LoginListProps) {
  const t = useTranslations("login"), id = useId();
  const { value, source, variable } = settings.allowed;
  const [text, setText] = useState(value.join("\n"));
  const { busy, problem, run } = useSave();
  const next = lines(text), wrong = next.filter((one) => !/^[^@\s]*@[^@\s]+\.[^@\s]+$/.test(one));
  const same = next.join() === value.join();
  return (
    <div className="grid gap-3">
      <label htmlFor={id} className="text-control font-semibold">{t("allowed")}</label>
      <p className="text-caption text-muted">{t("allowedNote")}</p>
      <Textarea id={id} rows={3} spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} />
      <SaveProblem problem={problem} />
      {wrong.length > 0 ? <Notice tone="danger">{t("notAnAddress", { values: wrong.join(", ") })}</Notice> : next.length === 0 && <Notice tone="warning">{t(settings.needsApproval ? "everybodyApproval" : "everybody")}</Notice>}
      <SourceLine source={source} variable={variable} />
      <div className="flex flex-wrap gap-2"><Button busy={busy} disabled={same || wrong.length > 0} onClick={() => void run(() => server.saveAllowed(next), onChanged)}>{t("saveAllowed")}</Button></div>
    </div>
  );
}

/** On and off, and back to the environment variables. */
export function Switches({ provider, settings, server, onChanged }: { provider: Provider } & LoginListProps) {
  const t = useTranslations("login");
  const [asking, setAsking] = useState(false);
  const { busy, problem, run } = useSave();
  const saved = provider.clientId.source === "saved" || provider.secret.source === "saved" || provider.organization?.source === "saved";
  const set = (on: boolean) => void run(() => server.saveProvider(provider.id, { on }), (value) => { setAsking(false); onChanged(value); });
  return (
    <div className="grid gap-3">
      <SaveProblem problem={problem} />
      {asking ? <OffQuestion name={provider.name} settings={settings} busy={busy} onKeep={() => setAsking(false)} onOff={() => set(false)} /> : (
        <div className="flex flex-wrap gap-2">
          <Button busy={busy} variant={provider.on || !isReady(provider) ? "secondary" : "primary"} disabled={!provider.on && !isReady(provider)} onClick={() => (provider.on ? setAsking(true) : set(true))}>{t(provider.on ? "turnOff" : "turnOn")}</Button>
          {saved && <Button variant="ghost" disabled={busy} onClick={() => void run(() => server.forgetProvider(provider.id), onChanged)}>{t("forget")}</Button>}
        </div>
      )}
    </div>
  );
}
