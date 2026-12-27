import { Avatar, Button, cn, Loading, Notice } from "@cognee-ui/core";
import { ArrowLeft, Plus } from "lucide-react";
import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import { KeyOnce } from "../connections/parts";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { CreateSystemAccount, SystemBadges, SystemDetails, useSystemLine, type SystemProps } from "./parts";
import type { SystemAccounts, SystemAccountsServer } from "./types";

/** The list stays in sight, with one account beside it. On a phone one of the two is shown. */
function SideBySide({ open, setOpen, ...rest }: SystemProps) {
  const t = useTranslations("system"), line = useSystemLine(rest.data.teams);
  const { accounts } = rest.data;
  const chosen = accounts.find(({ id }) => id === open);
  const account = chosen ?? accounts[0];
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <ul aria-label={t("title")} className={cn("divide-y divide-line overflow-hidden rounded-card border border-line bg-surface", chosen && "max-lg:hidden")}>
        {accounts.map((one) => (
          <li key={one.id}>
            <button type="button" aria-current={one.id === account.id ? "true" : undefined} onClick={() => setOpen(one.id)} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken", one.id === account.id && "lg:bg-selected lg:text-on-selected")}>
              <Avatar kind="system" name={one.name} />
              <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words text-control font-medium">{one.name}</span><SystemBadges account={one} /></span><span className={cn("block break-words text-caption", one.id === account.id ? "max-lg:text-muted" : "text-muted")}>{line(one)}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <section aria-label={account.name} className={cn("grid gap-5 rounded-card border border-line bg-surface p-5", !chosen && "max-lg:hidden")}>
        <div className="grid justify-items-start gap-2"><Button variant="ghost" className="lg:hidden" onClick={() => setOpen(null)}><ArrowLeft aria-hidden className="size-4" />{t("backToList")}</Button><h2 className="flex flex-wrap items-center gap-2 break-words text-heading">{account.name}<SystemBadges account={account} /></h2></div>
        <SystemDetails key={account.id} account={account} {...rest} onGone={() => setOpen(null)} />
      </section>
    </div>
  );
}

/** Accounts for tools. A new one is opened at once, because it still needs a key. */
export function SystemAccountsPage({ server, List = SideBySide }: { server: SystemAccountsServer; /** Another way to show them. */ List?: ComponentType<SystemProps> }) {
  const t = useTranslations("system");
  const { Link } = useApp();
  const { answer, retry, show } = useAnswer(() => server.list(), "system");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Only here, and gone when the dialog is closed.
  const [key, setKey] = useState<string | null>(null);
  const changed = (all: SystemAccounts) => show({ ok: true, value: all });
  const data = answer?.ok ? answer.value : null;
  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3"><h1 className="flex-1 basis-40 text-title">{t("title")}</h1><Link href="/settings/accounts" className={linkButton(false)}>{t("people")}</Link>{data && <Button variant="primary" onClick={() => setCreating(true)}><Plus aria-hidden className="size-4" />{t("create")}</Button>}</div>
      <p className="max-w-prose text-body text-muted">{t("note")}</p>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`loadProblems.${answer.problem === "notAllowed" || answer.problem === "offline" ? answer.problem : "unknown"}`)}</Notice>}
      {data && !data.mcpReady && <Notice tone="warning">{t("noSecret")}</Notice>}
      {data && (data.accounts.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{t("empty")}</p> : <List data={data} server={server} open={open} setOpen={setOpen} onChanged={changed} onKey={setKey} />)}
      {creating && data && <CreateSystemAccount data={data} server={server} onClose={() => setCreating(false)} onCreated={(id, all) => { changed(all); setCreating(false); setOpen(id); }} />}
      {key && <KeyOnce value={key} onClose={() => setKey(null)} />}
    </div>
  );
}
