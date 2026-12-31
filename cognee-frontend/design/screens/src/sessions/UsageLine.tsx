import { Badge, Button, Dialog, Input, Notice } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { Field } from "../connections/parts";
import { useAnswer } from "../shell/context";
import { useMoney } from "./money";
import type { ConversationProblem, ConversationServer, ModelPrice, ModelUse, Period, Usage } from "./types";

/** An estimate says so. Nothing is just nothing. */
function useCost() {
  const t = useTranslations("sessions.usage"), money = useMoney();
  return (cost: number) => (cost === 0 ? money(0) : t("about", { cost: money(cost) }));
}

/** What was used in the period, in one line. Each model stands folded below it, so that the list is not pushed away. It is asked for by itself: when that fails, the list is there all the same. */
export function UsageLine({ server, period }: { server: ConversationServer; period: Period }) {
  const t = useTranslations("sessions"), cost = useCost(), { answer, retry, look, show } = useAnswer(() => server.usage(period), period), [open, setOpen] = useState<string | null>(null);
  if (answer && !answer.ok) return answer.problem === "offline" || answer.problem === "unknown" ? <Notice tone="warning" action={<Button onClick={retry}>{t("retry")}</Button>}>{t("usage.fails")}</Notice> : null;
  const models = answer?.value.models ?? [], known = models.flatMap(({ cost }) => cost ?? []), without = models.length - known.length, chosen = models.find(({ model }) => model === open);
  if (answer && models.length === 0) return null;
  const name = t("usage.title", { period: t(`periods.${period}`) });
  return (
    <section aria-label={name}>
      <details className="rounded-card border border-line bg-surface">
        <summary className="min-h-11 cursor-pointer content-center px-4 py-2 text-control"><h2 className="inline font-semibold">{name}</h2>{" "}
          {!answer ? "…" : <><span className="tabular-nums">{t("tokens", { count: models.reduce((sum, { read, wrote }) => sum + read + wrote, 0) })}{known.length > 0 && <> · {cost(known.reduce((sum, one) => sum + one, 0))}</>}</span>{without > 0 && <span className="block text-caption text-muted">{t(known.length > 0 ? "usage.partly" : "usage.noneKnown", { count: without })}</span>}</>}
        </summary>
        {answer && <div className="border-t border-line px-4 pb-3">
          <ul className="divide-y divide-line">{models.map((one) => <Model key={one.model} one={one} onPrice={answer.value.maySetPrice ? () => setOpen(one.model) : undefined} />)}</ul>
          <p className="border-t border-line pt-3 text-caption text-muted">{t("usage.note")}</p>
        </div>}
      </details>
      {chosen && <PriceDialog server={server} period={period} one={chosen} onSaved={(usage) => { show({ ok: true, value: usage }); setOpen(null); }} onKnown={look} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Model({ one: { model, conversations, read, wrote, cost, price }, onPrice }: { one: ModelUse; onPrice?: () => void }) {
  const t = useTranslations("sessions.usage"), said = useCost();
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
      <div className="min-w-0 flex-1 basis-60"><p className="break-words text-control font-semibold">{model}</p><p className="text-caption text-muted">{[t("conversations", { count: conversations }), t("read", { count: read }), ...(wrote > 0 ? [t("wrote", { count: wrote })] : [])].join(" · ")}</p></div>
      <p className="flex flex-wrap items-center gap-2 text-control">{cost === null ? <span className="text-muted">{t("noPrice")}</span> : <span className="font-semibold tabular-nums">{said(cost)}</span>}{price && <Badge>{t("ownPrice")}</Badge>}</p>
      {onPrice && (price !== null || cost === null) && <Button aria-label={t(price ? "changeNamed" : "setNamed", { model })} onClick={onPrice}>{t(price ? "change" : "set")}</Button>}
    </li>
  );
}

const numberIn = (text: string) => (/^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : null);

function PriceDialog({ server, period, one: { model, wrote: used, price }, onSaved, onKnown, onClose }: { server: ConversationServer; period: Period; one: ModelUse; onSaved: (usage: Usage) => void; /** The server knows the price itself, so that what the page shows is old. */ onKnown: () => void; onClose: () => void }) {
  const t = useTranslations("sessions"), own = useId(), [read, setRead] = useState(price ? String(price.read) : ""), [wrote, setWrote] = useState(price ? String(price.wrote) : used === 0 ? "0" : "");
  // A model for embedding only reads, so nothing has to be put in for what it writes.
  const [busy, setBusy] = useState<"save" | "clear" | null>(null), [problem, setProblem] = useState<ConversationProblem | null>(null);
  const next = { read: numberIn(read), wrote: numberIn(wrote) }, known = problem === "priceKnown", wrong = (text: string) => text.trim() !== "" && numberIn(text) === null;
  async function put(price: ModelPrice | null) {
    setBusy(price ? "save" : "clear"); setProblem(null);
    const answer = await server.setPrice(model, price, period);
    if (answer.ok) return onSaved(answer.value);
    setBusy(null); setProblem(answer.problem);
    if (answer.problem === "priceKnown") onKnown();
  }
  const save = () => { if (busy === null && next.read !== null && next.wrote !== null) void put({ read: next.read, wrote: next.wrote }); };
  const field = (name: "read" | "wrote", text: string, change: (text: string) => void) => (
    <Field label={t(`usage.${name}Price`)}>{(id) => <><Input id={id} inputMode="decimal" autoComplete="off" value={text} {...(wrong(text) && { "aria-invalid": true, "aria-describedby": own + name })} onChange={(event) => change(event.target.value)} />{wrong(text) && <p id={own + name} className="text-caption text-danger">{t("usage.notNumber")}</p>}</>}</Field>
  );
  return (
    <Dialog title={known ? model : t(price ? "usage.changeNamed" : "usage.setNamed", { model })} description={known ? undefined : t("usage.priceNote")} closeLabel={t("close")} onClose={onClose}
      footer={<>{price && !known && <Button className="mr-auto" busy={busy === "clear"} disabled={busy === "save"} onClick={() => void put(null)}>{t("usage.clear")}</Button>}<Button onClick={onClose}>{t(known ? "close" : "cancel")}</Button>{!known && <Button type="submit" form={own} variant="primary" busy={busy === "save"} disabled={busy === "clear" || next.read === null || next.wrote === null}>{t("usage.save")}</Button>}</>}>
      <form id={own} className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); save(); }}>
        {problem && <div className="sm:col-span-2"><Notice tone={known ? "info" : "danger"}>{t(`problems.${problem}`)}</Notice></div>}
        {!known && <>{field("read", read, setRead)}{field("wrote", wrote, setWrote)}</>}
      </form>
    </Dialog>
  );
}
