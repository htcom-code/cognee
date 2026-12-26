import { Button, Loading, Notice } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import { Failed, PasswordField, submit, useAsk } from "./parts";
import type { ProfileServer } from "./types";

/** Of the person's own settings: who they are signed in as, and the password if they have one. */
export function ProfilePage({ server }: { server: ProfileServer }) {
  const t = useTranslations("signIn");
  const { answer, retry } = useAnswer(() => server.profile(), "profile");
  const [open, setOpen] = useState(false), [told, setTold] = useState(false);
  const [current, setCurrent] = useState(""), [next, setNext] = useState("");
  const { busy, problem, run } = useAsk();
  if (!answer) return <Loading>{t("loading")}</Loading>;
  if (!answer.ok) return <Failed problem={answer.problem} retry={retry} />;
  const { email, hasPassword, passwordLength } = answer.value;
  const close = () => { setOpen(false); setCurrent(""); setNext(""); };
  return (
    <div className="mx-auto grid max-w-2xl gap-6">
      <h1 className="text-title">{t("profileTitle")}</h1>
      {told && <Notice tone="success">{t("changed")}</Notice>}
      <div className="divide-y divide-line rounded-card border border-line bg-surface">
        <div className="p-4"><p className="text-caption text-muted">{t("email")}</p><p className="break-words text-control font-medium">{email}</p></div>
        <div className="grid gap-4 p-4">
          <div className="flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1 basis-60"><h2 className="text-control font-semibold">{t("password")}</h2><p className="text-control text-muted">{t(hasPassword ? "passwordNote" : "noPassword")}</p></div>{hasPassword && !open && <Button onClick={() => { setTold(false); setOpen(true); }}>{t("change")}</Button>}</div>
          {open && (
            <form className="grid gap-4" onSubmit={submit(() => void run(() => server.changePassword(current, next), () => { close(); setTold(true); }))}>
              {problem && <Notice tone="danger">{t(problem === "wrong" ? "wrongCurrent" : `problems.${problem}`)}</Notice>}
              <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
              <PasswordField current label={t("currentPassword")} value={current} onChange={setCurrent} />
              <PasswordField label={t("newPassword")} length={passwordLength} value={next} onChange={setNext} />
              <div className="flex justify-end gap-2"><Button onClick={close}>{t("cancel")}</Button><Button type="submit" variant="primary" busy={busy}>{t("savePassword")}</Button></div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
