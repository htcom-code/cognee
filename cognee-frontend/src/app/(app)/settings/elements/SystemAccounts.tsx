"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACCOUNT_KEY } from "@/modules/accounts/useAccount";
import {
  changeSystemAccount, createSystemAccount, deleteSystemAccount, getAllTeams, getSystemAccounts, issueSystemKey, revokeSystemKey,
  setSystemAccountBlocked, type SystemAccount, type SystemAccountChange, type SystemKey,
} from "@/modules/accounts/systemAccounts";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { InlineCodeBlock } from "@/ui/elements/InlineCodeBlock";
import ModalShell from "@/ui/elements/ModalShell";
import { modalHintStyle, modalTitleStyle } from "@/ui/elements/modalStyles";
import { ghostButtonStyle, inputStyle, primaryButtonStyle, selectStyle } from "@/ui/elements/panelTokens";
import { notifySuccess } from "@/utils/memberNotifications";
import { notifyError } from "@/utils/notifyError";
import styles from "../SettingsPage.module.css";
import DecisionDialog from "./DecisionDialog";

type Access = "read" | "write";
interface Question { title: string; note: string; confirm: string; action: () => Promise<void>; done: string }
type Change = (action: () => Promise<void>, done: string) => void;

/** Accounts for tools: create them, issue and revoke their keys. For server administrators. */
export default function SystemAccounts(): ReactElement | null {
  const t = useTranslations("settings.system");
  const tErr = useTranslations("errors");
  const { localInstance } = useCogniInstance();
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState<Question | null>(null);
  // Kept in this component only, and gone when the dialog closes.
  const [newKey, setNewKey] = useState<{ account: string; key: string } | null>(null);
  const { data, isError } = useQuery({ queryKey: [...ACCOUNT_KEY, "system"], queryFn: () => getSystemAccounts(localInstance), retry: false });
  const teams = useQuery({ queryKey: [...ACCOUNT_KEY, "all-teams"], queryFn: () => getAllTeams(localInstance), retry: false });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ACCOUNT_KEY });
  const mutation = useMutation({
    mutationFn: ({ action }: { action: () => Promise<void>; done: string }) => action(),
    onSuccess: (_, { done }) => notifySuccess(t("changed"), done),
    onError: (error) => notifyError(t("notChanged"), error, tErr),
    onSettled: refresh,
  });
  const change: Change = (action, done) => mutation.mutate({ action, done });

  if (isError) return <section className={styles.card}><p className={styles.subtitle} role="alert">{t("failed")}</p></section>;
  if (!data) return null;

  return (
    <section className={styles.card}>
      <h2>{t("title")}</h2>
      <p className={styles.subtitle}>{t("note")}</p>
      {!data.mcpReady && <p className={styles.warning} role="alert">{t("noSecret")}</p>}
      {data.accounts.map((account) => (
        <Account key={account.id} account={account} teams={teams.data ?? []} busy={mutation.isPending} change={change} ask={setQuestion}
          onIssue={(name) => change(async () => setNewKey({ account: account.name, key: await issueSystemKey(account.id, name, localInstance) }), t("issued"))} />
      ))}
      <Create teams={teams.data ?? []} busy={mutation.isPending} onCreate={(name, teamId, access) => mutation.mutateAsync({
        action: () => createSystemAccount(name, teamId, access, localInstance), done: t("created", { name }),
      })} />
      {question && (
        <DecisionDialog title={question.title} note={question.note} confirm={question.confirm} asksReason={false}
          onConfirm={() => change(question.action, question.done)} onClose={() => setQuestion(null)} />
      )}
      {newKey && (
        <ModalShell onClose={() => setNewKey(null)} width={560} label={t("newKey", { name: newKey.account })}>
          <h2 style={modalTitleStyle}>{t("newKey", { name: newKey.account })}</h2>
          <p style={modalHintStyle}>{t("newKeyNote")}</p>
          <InlineCodeBlock code={newKey.key} />
          <button type="button" style={{ ...primaryButtonStyle, alignSelf: "flex-end" }} onClick={() => setNewKey(null)}>{t("keySaved")}</button>
        </ModalShell>
      )}
    </section>
  );
}

interface AccountProps {
  account: SystemAccount;
  teams: { id: string; name: string }[];
  busy: boolean;
  change: Change;
  ask: (question: Question) => void;
  onIssue: (name: string | null) => void;
}

function Account({ account, teams, busy, change, ask, onIssue }: AccountProps): ReactElement {
  const t = useTranslations("settings.system");
  const tSettings = useTranslations("settings");
  const locale = useLocale();
  const { localInstance } = useCogniInstance();
  const [keyName, setKeyName] = useState("");
  const { name } = account;

  function set(limits: SystemAccountChange): void {
    change(() => changeSystemAccount(account.id, limits, localInstance), t("changedNote", { name }));
  }

  function submitKey(event: FormEvent): void {
    event.preventDefault();
    onIssue(keyName.trim() || null);
    setKeyName("");
  }

  function used(key: SystemKey): string {
    return key.lastUsedAt ? t("lastUsed", { time: new Date(key.lastUsedAt).toLocaleString(locale) }) : t("neverUsed");
  }

  return (
    <div className={styles.section} role="group" aria-label={name}>
      <div className="flex items-center gap-2" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <h3 className={styles.label} style={{ margin: 0 }}>
          {name} <span className={styles.subtitle}>· {account.team ?? t("noTeam")}{account.isBlocked && ` · ${t("blocked")}`}</span>
        </h3>
        <div className="flex gap-2">
          <button type="button" style={ghostButtonStyle} disabled={busy}
            onClick={() => account.isBlocked
              ? change(() => setSystemAccountBlocked(account.id, false, localInstance), t("unblocked", { name }))
              : ask({
                title: t("blockQuestion", { name }), note: t("blockNote"), confirm: t("block"), done: t("isBlocked", { name }),
                action: () => setSystemAccountBlocked(account.id, true, localInstance),
              })}>
            {t(account.isBlocked ? "unblock" : "block")}
          </button>
          <button type="button" style={ghostButtonStyle} disabled={busy}
            onClick={() => ask({
              title: t("deleteQuestion", { name }), note: t("deleteNote"), confirm: t("delete"), done: t("deleted", { name }),
              action: () => deleteSystemAccount(account.id, localInstance),
            })}>
            {t("delete")}
          </button>
        </div>
      </div>
      <div className={`flex items-center gap-4 ${styles.field}`} style={{ flexWrap: "wrap", fontSize: 14 }}>
        {account.team === null ? (
          <select aria-label={t("putIntoTeam", { name })} style={selectStyle} value="" disabled={busy} onChange={(event) => set({ teamId: event.target.value })}>
            <option value="" disabled>{tSettings("team.chooseTeam")}</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        ) : (
          <select aria-label={tSettings("members.accessOf", { email: name })} style={selectStyle} value={account.access} disabled={busy}
            onChange={(event) => set({ access: event.target.value as Access })}>
            <option value="read">{tSettings("levels.read")}</option>
            <option value="write">{tSettings("levels.write")}</option>
          </select>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={account.apiAccess} disabled={busy} onChange={(event) => set({ apiAccess: event.target.checked })} />
          {t("apiAccess")}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={account.renewsKeys} disabled={busy} onChange={(event) => set({ renewsKeys: event.target.checked })} />
          {t("renewsKeys")}
        </label>
      </div>
      {account.keys.length > 0 && (
        <ul className={styles.field} style={{ listStyle: "none", padding: 0, margin: "12px 0 0" }}>
          {account.keys.map((key) => (
            <li key={key.id} className="flex items-center gap-2" style={{ fontSize: 14, padding: "4px 0" }}>
              <code>{key.label}</code>
              <span>{key.name}</span>
              <span className={styles.subtitle} style={{ flex: 1 }}>{used(key)}</span>
              <button type="button" style={ghostButtonStyle} disabled={busy} aria-label={t("revokeOf", { key: key.name ?? key.label, name })}
                onClick={() => ask({
                  title: t("revokeQuestion", { key: key.name ?? key.label }), note: t("revokeNote"), confirm: t("revoke"), done: t("revoked"),
                  action: () => revokeSystemKey(account.id, key.id, localInstance),
                })}>
                {t("revoke")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className={`flex items-center gap-2 ${styles.field}`} onSubmit={submitKey}>
        <input aria-label={t("keyNameOf", { name })} placeholder={t("keyName")} style={{ ...inputStyle, flex: 1, minWidth: 0 }} value={keyName}
          onChange={(event) => setKeyName(event.target.value)} />
        <button type="submit" style={{ ...ghostButtonStyle, whiteSpace: "nowrap" }} disabled={busy} aria-label={t("issueOf", { name })}>{t("issue")}</button>
      </form>
    </div>
  );
}

interface CreateProps {
  teams: { id: string; name: string }[];
  busy: boolean;
  onCreate: (name: string, teamId: string, access: Access) => Promise<void>;
}

function Create({ teams, busy, onCreate }: CreateProps): ReactElement {
  const t = useTranslations("settings.system");
  const tSettings = useTranslations("settings");
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [access, setAccess] = useState<Access>("read");

  function submit(event: FormEvent): void {
    event.preventDefault();
    // A refusal is shown by the mutation, and what was typed stays.
    onCreate(name.trim(), teamId, access).then(() => setName(""), () => {});
  }

  return (
    <div className={styles.section}>
      <h3 className={styles.label}>{t("create")}</h3>
      <form className="flex items-center gap-2" style={{ flexWrap: "wrap" }} onSubmit={submit}>
        <input required aria-label={t("name")} placeholder={t("name")} style={{ ...inputStyle, flex: 1, minWidth: 160 }} value={name}
          onChange={(event) => setName(event.target.value)} />
        <select required aria-label={tSettings("account.team")} style={selectStyle} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
          <option value="" disabled>{tSettings("team.chooseTeam")}</option>
          {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
        </select>
        <select aria-label={tSettings("members.access")} style={selectStyle} value={access} onChange={(event) => setAccess(event.target.value as Access)}>
          <option value="read">{tSettings("levels.read")}</option>
          <option value="write">{tSettings("levels.write")}</option>
        </select>
        <button type="submit" style={primaryButtonStyle} disabled={busy}>{t("createOne")}</button>
      </form>
    </div>
  );
}
