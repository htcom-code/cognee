import { Badge, Button, ChoiceCards, Dialog, Input, Notice } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useApp } from "../shell/context";
import { useAgo } from "../shell/time";
import { placeOf } from "../sources/parts";
import { McpFailed, McpMark } from "./parts";
import type { McpAccount, McpAnswer, McpCard, McpProblem, McpServer, Reach } from "./types";

export interface McpSourceCardProps { card: McpCard; /** Nothing above it says whose account it is. */ whoseToo?: boolean; administers: boolean; /** Otherwise nothing is offered that the server would refuse. */ mayWrite: boolean; busy: string | null; problem: McpProblem | null; server: McpServer; run: (ask: () => Promise<McpAnswer<null>>) => Promise<boolean> }

/** Looks like the card of a service that came with the server. Whose account it is and what is allowed stand where that one says what it brings. */
export function McpSourceCard({ card, whoseToo, administers, mayWrite, busy, problem, server, run }: McpSourceCardProps) {
  const t = useTranslations("mcp"), x = useTranslations("sources"), { Link } = useApp(), [asking, setAsking] = useState(false), { id, name, whose, team, reach, brings, mine, signIn, accounts } = card;
  const open = signIn === "none", works = mine !== null && !mine.ended, may = mayWrite && (whose === "each" || administers), asksFirst = whose === "team" || reach === "write" || signIn === "key";
  const facts = [team ? t("ofTeam", { team: team.name }) : whoseToo && t("factEach"), t(`reaches.${reach}`), !brings && t("factUses")].filter(Boolean).join(" · ");
  return (
    <section aria-label={name} className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex items-center gap-3 px-4 py-3"><McpMark of={card} /><div className="min-w-0 flex-1"><h3 className="break-words text-heading">{name}</h3><p className="text-caption text-muted">{facts}</p></div>
        {!open && !works && may && !asking && <Button className="shrink-0" aria-label={x("connectNamed", { name })} busy={busy === id} disabled={busy !== null && busy !== id} onClick={() => asksFirst ? setAsking(true) : void run(() => server.connect(id, "read", ""))}>{x(mine?.ended ? "again" : "connect")}</Button>}
      </div>
      {asking && may && <Connecting card={card} busy={busy === id} onClose={() => setAsking(false)} onGo={async (wish, key) => { if (await run(() => server.connect(id, wish, key))) setAsking(false); }} />}
      {problem && (mayWrite || problem !== "notAllowed") && <div className="px-4 pb-3"><McpFailed problem={problem} name={name} /></div>}
      {mine && <Account card={card} account={mine} may={may} mayEnd={!mayWrite && whose === "each" && !mine.ended} problem={problem} busy={busy === id} onChange={(wish) => run(() => server.change(id, wish))} onEnd={() => run(() => server.end(id))} />}
      {!mine && whose === "team" && !may && <p className="border-t border-line px-4 py-3 text-control text-muted">{t("teamNotYet")}</p>}
      {administers && <div className="flex items-center gap-3 border-t border-line py-1 pl-4 pr-1"><span className="min-w-0 flex-1 text-caption text-muted">{whose === "team" ? t("teamOne") : x("app.accounts", { count: accounts ?? 0 })}</span><Link href={`/settings/sources/${id}`} aria-label={t("settingsNamed", { name })} className="inline-flex min-h-11 items-center rounded-control px-3 text-control font-semibold hover:bg-sunken">{t("settings")}</Link></div>}
    </section>
  );
}

const useReaches = () => { const t = useTranslations("mcp"); return (["read", "write"] as const).map((value) => ({ value, label: t(`ownReaches.${value}`), note: t(`ownReachNotes.${value}`) })); };

/** What to know before the sign-in, and never more than there is to decide. */
function Connecting({ card: { name, whose, team, reach, signIn, brings }, busy, onClose, onGo }: { card: McpCard; busy: boolean; onClose: () => void; onGo: (reach: Reach, key: string) => Promise<void> }) {
  const t = useTranslations("mcp"), x = useTranslations("sources"), [wish, setWish] = useState<Reach>(reach), [key, setKey] = useState(""), reaches = useReaches();
  return (
    <div className="grid gap-4 border-t border-line p-4">
      {whose === "team" ? <Notice tone="info">{t("teamSees", { team: team?.name ?? "" })}</Notice> : <p className="text-control">{t(brings ? "ownBrings" : "ownUses", { name })}</p>}
      {whose === "each" && reach === "write" && <div className="grid gap-2"><p className="text-control font-semibold">{t("ownReach")}</p><ChoiceCards aria-label={t("ownReach")} value={wish} onChange={setWish} options={reaches} /></div>}
      {signIn === "key" && <Field label={t(whose === "team" ? "key" : "ownKey")} note={t("ownKeyNote", { name })}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />}</Field>}
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{x("cancel")}</Button><Button variant="primary" busy={busy} disabled={signIn === "key" && !key} onClick={() => void onGo(wish, key)}>{t(signIn === "key" ? "connectKey" : "toLogin", { name })}</Button></div>
    </div>
  );
}

function Account({ card: { id, name, whose, team, reach }, account, may, mayEnd, problem, busy, onChange, onEnd }: { card: McpCard; account: McpAccount; may: boolean; /** Ending it is all the person may do. */ mayEnd: boolean; problem: McpProblem | null; busy: boolean; onChange: (reach: Reach) => Promise<boolean>; onEnd: () => Promise<boolean> }) {
  const t = useTranslations("mcp"), x = useTranslations("sources"), ago = useAgo(), { Link } = useApp(), reaches = useReaches(), [managing, setManaging] = useState(false), [ending, setEnding] = useState<"asks" | "failed" | null>(null), [wish, setWish] = useState(account.reach), { dataset, ended, lastAt, items } = account;
  const lower = whose === "each" && reach === "write" && account.reach === "read";
  return (
    <div className="grid gap-1 border-t border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><p className="min-w-0 break-words text-body font-semibold">{account.account ?? x("noAccount")}</p>{ended && <Badge tone="danger">{x("states.ended")}</Badge>}{lower && <Badge>{t("lowered")}</Badge>}
        {may && !ended && <Button variant="ghost" className="-my-1 -mr-3 ml-auto" aria-label={t("manageNamed", { name })} onClick={() => { setWish(account.reach); setManaging(true); }}>{t("manage")}</Button>}
        {mayEnd && <Button variant="ghost" className="-my-1 -mr-3 ml-auto" aria-label={x("endNamed", { name })} onClick={() => setEnding("asks")}>{x("end")}…</Button>}</div>
      <p className="text-caption text-muted">{[whose === "team" && t("connectedBy", { email: account.byEmail, ago: ago(account.at) }), !ended && lastAt && x("last", { ago: ago(lastAt) }), items !== null && x("items", { count: items })].filter(Boolean).join(" · ")}</p>
      {dataset && <p className="text-control">{x("filled")} <Link href={`/datasets/${dataset.id}`} className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4 xl:min-h-0">{dataset.name}</Link></p>}
      {account.sourceId && may && !ended && <Link href={placeOf({ id: account.sourceId, provider: { id } })} aria-label={t("comesNamed", { name })} className="inline-flex min-h-11 items-center justify-self-start text-control font-semibold underline underline-offset-4 xl:min-h-0">{t("comes")}</Link>}
      {ended && <p className="text-control">{t(whose === "each" ? may ? "endedOwn" : "endedOwnRead" : may ? "endedTeamAdmin" : "endedTeam", { name })} {dataset && x("dataStays")}</p>}
      {ending && mayEnd && (
        <Dialog title={x("endQuestion", { name })} closeLabel={x("close")} onClose={() => setEnding(null)} footer={<><Button onClick={() => setEnding(null)}>{x("cancel")}</Button><Button variant="danger" busy={busy} onClick={async () => setEnding(await onEnd() ? null : "failed")}>{x("end")}</Button></>}>
          <div className="grid gap-4">{ending === "failed" && problem && <McpFailed problem={problem} name={name} />}<p className="text-body">{x(dataset ? "endRead" : "endReadEmpty")}</p></div>
        </Dialog>
      )}
      {managing && may && (
        <Dialog title={t(whose === "team" ? "manageTeam" : "manageOwn", { name })} closeLabel={x("close")} onClose={() => setManaging(false)} footer={whose === "each" && reach === "write" ? <Button variant="primary" busy={busy} disabled={wish === account.reach} onClick={async () => { if (await onChange(wish)) setManaging(false); }}>{x("save")}</Button> : undefined}>
          <div className="grid gap-5">
            {whose === "team" && <Notice tone="info">{t("teamSees", { team: team?.name ?? "" })}</Notice>}
            {whose === "each" && (reach === "write" ? <div className="grid gap-2"><p className="text-control font-semibold">{t("ownReach")}</p><ChoiceCards aria-label={t("ownReach")} value={wish} onChange={setWish} options={reaches} /></div> : <p className="text-control">{t("onlyRead", { name })}</p>)}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4"><p className="min-w-0 flex-1 basis-52 text-control text-muted">{t(whose === "team" ? "endTeamNote" : "endOwnNote")}</p><Button busy={busy} onClick={async () => { if (await onEnd()) setManaging(false); }}>{x("end")}</Button></div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
