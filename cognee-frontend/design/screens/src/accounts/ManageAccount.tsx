import { Button, Dialog, Notice, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import type { AccountRow, AccountsProblem } from "./types";

interface Props { account: AccountRow; isYou: boolean; /** The only administrator of the server. */ isLast: boolean; busy: boolean; problem: AccountsProblem | null; onClose: () => void; onBlock: (reason: string | null) => void; onAdministrator: (on: boolean) => void }

/** What can be done with an account that is in: administering the server, and ending the access. */
export function ManageAccount({ account: { email, isAdministrator }, isYou, isLast, busy, problem, onClose, onBlock, onAdministrator }: Props) {
  const t = useTranslations("accounts");
  const [asking, setAsking] = useState<"administrator" | "block" | null>(null);
  const [reason, setReason] = useState("");
  const id = useId();
  const cancel = <Button onClick={() => setAsking(null)}>{t("cancel")}</Button>;
  return (
    <Dialog title={t("manageNamed", { email })} closeLabel={t("close")} onClose={onClose} footer={<Button onClick={onClose}>{t("close")}</Button>}>
      <div className="grid gap-5">
        {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
        <section className="grid justify-items-start gap-3">
          <div><h3 className="text-control font-semibold">{t("administrator")}</h3><p className="text-control text-muted">{t(isLast ? "lastNote" : "administratorNote")}</p></div>
          {!isLast && (asking !== "administrator" ? <Button onClick={() => setAsking("administrator")}>{t(isAdministrator ? "unname" : "name")}</Button> : (
            <div role="group" aria-label={t(isAdministrator ? "unname" : "name")} className="grid w-full gap-3 rounded-card bg-sunken p-4"><p className="text-control">{t(!isAdministrator ? "nameQuestion" : isYou ? "unnameYou" : "unnameQuestion")}</p><div className="flex flex-wrap gap-2">{cancel}<Button variant="primary" busy={busy} onClick={() => onAdministrator(!isAdministrator)}>{t(isAdministrator ? "unname" : "name")}</Button></div></div>
          ))}
        </section>
        {!isLast && !isYou && (
          <section className="grid justify-items-start gap-3 border-t border-line pt-5">
            <div><h3 className="text-control font-semibold">{t("block")}</h3><p className="text-control text-muted">{t("blockNote")}</p></div>
            {asking !== "block" ? <Button onClick={() => setAsking("block")}>{t("block")}…</Button> : (
              <div role="group" aria-label={t("block")} className="grid w-full gap-3 rounded-card bg-sunken p-4">
                <label htmlFor={id} className="text-control font-semibold">{t("reason")}</label>
                <Textarea id={id} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
                <div className="flex flex-wrap gap-2">{cancel}<Button variant="danger" busy={busy} onClick={() => onBlock(reason.trim() || null)}>{t("block")}</Button></div>
              </div>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
