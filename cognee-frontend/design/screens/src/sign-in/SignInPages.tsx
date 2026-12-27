import { Button, Loading, Notice, ProviderLogo } from "@cognee-ui/core";
import { useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { OutsideHeader } from "../shell/Outside";
import { EmailField, Failed, Head, PasswordField, Problem, submit, textLink, useAsk } from "./parts";
import type { SignInAnswer, SignInOptions, SignInServer } from "./types";

export type SignInScreen = "signIn" | "signUp" | "sent" | "confirmed" | "forgot" | "forgotSent" | "reset" | "resetDone";
export interface SignInFrameProps { screen: SignInScreen; options: SignInOptions | null; children: ReactNode }
interface Shared { server: SignInServer; options: SignInOptions }

function Providers({ options }: { options: SignInOptions }) {
  const t = useTranslations("signIn");
  if (options.providers.length === 0) return null;
  return (
    <>
      <div className="grid gap-2">{options.providers.map(({ id, name, href }) => <a key={id} href={href} className={`${linkButton(false)} gap-2`}><ProviderLogo provider={id} />{t("with", { provider: name })}</a>)}</div>
      <p className="flex items-center gap-3 text-caption text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t("or")}</p>
    </>
  );
}

function SignIn({ server, options, onDone }: Shared & { onDone: () => void }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const { busy, problem, run } = useAsk();
  return (
    <div className="grid gap-5">
      <Head title={t("title")} />
      {options.providerProblem && !problem && <Notice tone="danger">{t(`providerProblems.${options.providerProblem}`)}</Notice>}
      <Providers options={options} />
      <form className="grid gap-4" onSubmit={submit(() => void run(() => server.signIn(email.trim(), password), onDone))}>
        <Problem problem={problem} />
        <EmailField value={email} onChange={setEmail} />
        <PasswordField current label={t("password")} value={password} onChange={setPassword} />
        <Button type="submit" variant="primary" busy={busy}>{t("signIn")}</Button>
      </form>
      <p className="flex flex-wrap justify-between gap-x-6 text-control"><Link href="/forgot" className={textLink}>{t("forgot")}</Link>{options.signUp && <Link href="/sign-up" className={textLink}>{t("toSignUp")}</Link>}</p>
    </div>
  );
}

function SignUp({ server, options, onSent }: Shared & { onSent: (email: string) => void }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const { busy, problem, run } = useAsk();
  if (!options.signUp) return <div className="grid gap-5"><Head title={t("closedTitle")} note={t("closedNote")} /><Link href="/sign-in" className={linkButton(true)}>{t("toSignIn")}</Link></div>;
  return (
    <div className="grid gap-5">
      <Head title={t("signUpTitle")} note={t(options.needsApproval ? "signUpNoteApproval" : "signUpNote")} />
      <Providers options={options} />
      <form className="grid gap-4" onSubmit={submit(() => void run(() => server.signUp(email.trim(), password), () => onSent(email.trim())))}>
        <Problem problem={problem} />
        <EmailField value={email} onChange={setEmail} />
        <PasswordField label={t("password")} length={options.passwordLength} value={password} onChange={setPassword} />
        <Button type="submit" variant="primary" busy={busy}>{t("signUp")}</Button>
      </form>
      <p className="text-control">{t("hasAccount")} <Link href="/sign-in" className={textLink}>{t("toSignIn")}</Link></p>
    </div>
  );
}

function Sent({ title, note, again }: { title: string; note: string; again: () => Promise<SignInAnswer<null>> }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const { busy, problem, run } = useAsk();
  const [told, setTold] = useState(false);
  return (
    <div className="grid gap-5">
      <Head good="mail" title={title} note={note} />
      <p className="text-control text-muted">{t("noMail")}</p>
      <Problem problem={problem} />
      {told && <Notice tone="success">{t("sentAgain")}</Notice>}
      <div className="flex flex-wrap gap-2"><Button busy={busy} onClick={() => { setTold(false); void run(again, () => setTold(true)); }}>{t("sendAgain")}</Button><Link href="/sign-in" className={`${textLink} px-3 text-control`}>{t("toSignIn")}</Link></div>
    </div>
  );
}

function Confirm({ server, token }: { server: SignInServer; token: string }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const { answer, retry } = useAnswer(() => server.confirm(token), token);
  if (!answer) return <Loading>{t("confirming")}</Loading>;
  if (!answer.ok) return answer.problem === "linkExpired" ? <div className="grid gap-5"><Head title={t("expiredTitle")} note={t("expiredNote")} /><Link href="/sign-up" className={linkButton(true)}>{t("signUpAgain")}</Link></div> : <Failed problem={answer.problem} retry={retry} />;
  return <div className="grid gap-5"><Head good="done" title={t("confirmedTitle")} note={t(answer.value === "waits" ? "confirmedWaits" : "confirmedReady")} /><Link href="/sign-in" className={linkButton(true)}>{t("signIn")}</Link></div>;
}

function Forgot({ server, onSent }: { server: SignInServer; onSent: (email: string) => void }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const [email, setEmail] = useState("");
  const { busy, problem, run } = useAsk();
  return (
    <form className="grid gap-5" onSubmit={submit(() => void run(() => server.askReset(email.trim()), () => onSent(email.trim())))}>
      <Head title={t("forgotTitle")} note={t("forgotNote")} />
      <Problem problem={problem} />
      <EmailField value={email} onChange={setEmail} />
      <Button type="submit" variant="primary" busy={busy}>{t("sendLink")}</Button>
      <Link href="/sign-in" className={`${textLink} justify-self-start text-control`}>{t("toSignIn")}</Link>
    </form>
  );
}

function Reset({ server, options, token, onDone }: Shared & { token: string; onDone: () => void }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const { answer, retry } = useAnswer(() => server.resetFor(token), token);
  const [password, setPassword] = useState("");
  const { busy, problem, run } = useAsk();
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return answer.problem === "linkExpired" ? <div className="grid gap-5"><Head title={t("expiredTitle")} note={t("resetExpiredNote")} /><Link href="/forgot" className={linkButton(true)}>{t("newLink")}</Link></div> : <Failed problem={answer.problem} retry={retry} />;
  return (
    <form className="grid gap-5" onSubmit={submit(() => void run(() => server.reset(token, password), onDone))}>
      <Head title={t("resetTitle")} note={t("resetNote", { email: answer.value.email })} />
      <Problem problem={problem} />
      <input type="email" name="email" autoComplete="username" value={answer.value.email} readOnly hidden />
      <PasswordField label={t("newPassword")} length={options.passwordLength} value={password} onChange={setPassword} />
      <Button type="submit" variant="primary" busy={busy}>{t("savePassword")}</Button>
    </form>
  );
}

/** One card in the middle, and nothing beside it. */
export function CardFrame({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh flex-col"><OutsideHeader /><main className="mx-auto w-full max-w-lg flex-1 px-4 py-6 sm:py-12"><div className="rounded-card border border-line bg-surface p-6 sm:p-8">{children}</div></main></div>;
}

/** Everything before somebody is in. The address says which screen. */
export function SignInPages({ server, Frame = CardFrame }: { server: SignInServer; /** What stands around it. */ Frame?: ComponentType<SignInFrameProps> }) {
  const t = useTranslations("signIn");
  const { path, go, Link } = useApp();
  const { answer, retry } = useAnswer(() => server.options(), "options");
  // The address stays here, not in the one of the page, where others could read it later.
  const [email, setEmail] = useState("");
  const [, place, part = ""] = path.split("/");
  const sent = part === "sent" && email !== "";
  const screen: SignInScreen = place === "sign-up" ? (sent ? "sent" : "signUp") : place === "confirm" ? "confirmed" : place === "forgot" ? (sent ? "forgotSent" : "forgot") : place === "reset" ? (part === "done" ? "resetDone" : "reset") : "signIn";
  const options = answer?.ok ? answer.value : null;
  const onSent = (to: string) => (value: string) => { setEmail(value); go(to); };
  return (
    <Frame screen={screen} options={options}>
      {!answer ? <Loading>{t("loading")}</Loading> : !options ? <Failed problem={answer.ok ? "unknown" : answer.problem} retry={retry} />
        : screen === "signUp" ? <SignUp server={server} options={options} onSent={onSent("/sign-up/sent")} />
        : screen === "sent" ? <Sent title={t("sentTitle")} note={t("sentNote", { email })} again={() => server.sendAgain(email)} />
        : screen === "confirmed" ? <Confirm server={server} token={part} />
        : screen === "forgot" ? <Forgot server={server} onSent={onSent("/forgot/sent")} />
        : screen === "forgotSent" ? <Sent title={t("forgotSentTitle")} note={t("forgotSentNote", { email })} again={() => server.askReset(email)} />
        : screen === "reset" ? <Reset server={server} options={options} token={part} onDone={() => go("/reset/done")} />
        : screen === "resetDone" ? <div className="grid gap-5"><Head good="done" title={t("resetDoneTitle")} note={t("resetDoneNote")} /><Link href="/sign-in" className={linkButton(true)}>{t("signIn")}</Link></div>
        : <SignIn server={server} options={options} onDone={() => go("/home")} />}
    </Frame>
  );
}
