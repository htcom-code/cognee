import { Button, Input, Notice } from "@cognee-ui/core";
import { CircleCheck, Eye, EyeOff, Mail } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { SignInAnswer, SignInProblem } from "./types";

export const textLink = "inline-flex min-h-11 items-center font-semibold underline underline-offset-4 xl:min-h-0";

export function useAsk() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  async function run<Value>(ask: () => Promise<SignInAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) done(answer.value); else setProblem(answer.problem);
  }
  return { busy, problem, run };
}

export function Problem({ problem }: { problem: SignInProblem | null }) {
  const t = useTranslations("signIn.problems");
  return problem && <Notice tone="danger">{t(problem)}</Notice>;
}

export function Head({ title, note, good }: { title: string; note?: ReactNode; good?: "mail" | "done" }) {
  const Icon = good === "mail" ? Mail : CircleCheck;
  return (
    <div>
      {good && <span aria-hidden className="mb-5 grid size-12 place-items-center rounded-full bg-success-soft text-success"><Icon className="size-5" /></span>}
      <h1 className="break-words text-title">{title}</h1>{note && <p className="mt-2 break-words text-body text-muted">{note}</p>}
    </div>
  );
}

export function EmailField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations("signIn"), id = useId();
  return <div className="grid gap-1.5"><label htmlFor={id} className="text-control font-semibold">{t("email")}</label><Input id={id} type="email" name="email" autoComplete="username" required value={value} onChange={(event) => onChange(event.target.value)} /></div>;
}

/** Can be made visible, in place of typing it twice. */
export function PasswordField({ label, value, onChange, length, current }: { label: string; value: string; onChange: (value: string) => void; /** For a new one. */ length?: number; current?: boolean }) {
  const t = useTranslations("signIn"), id = useId();
  const [seen, setSeen] = useState(false);
  const Icon = seen ? EyeOff : Eye;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-control font-semibold">{label}</label>
      <span className="flex gap-2">
        <Input id={id} type={seen ? "text" : "password"} name={current ? "current-password" : "new-password"} autoComplete={current ? "current-password" : "new-password"} required minLength={length} aria-describedby={length ? `${id}-rule` : undefined} className="min-w-0 flex-1" value={value} onChange={(event) => onChange(event.target.value)} />
        <Button size="icon" aria-label={t(seen ? "hidePassword" : "showPassword")} onClick={() => setSeen(!seen)}><Icon aria-hidden className="size-4" /></Button>
      </span>
      {length && <p id={`${id}-rule`} className="text-caption text-muted">{t("passwordRule", { count: length })}</p>}
    </div>
  );
}

export const submit = (done: () => void) => (event: FormEvent) => { event.preventDefault(); done(); };

export function Failed({ problem, retry }: { problem: SignInProblem; retry: () => void }) {
  const t = useTranslations("signIn");
  return <div className="grid gap-4"><h1 className="text-title">{t("failedTitle")}</h1><Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${problem}`)}</Notice></div>;
}
