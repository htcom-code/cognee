import { Button, Checkbox, cn, Dialog } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import type { Dataset } from "../datasets/types";

/** Which datasets are shown as one graph. One without a graph has nothing to show. */
export function ChooseDatasets({ all, chosen, onChosen, onClose }: { all: Dataset[]; chosen: string[]; onChosen: (ids: string[]) => void; onClose: () => void }) {
  const t = useTranslations("graph.several"), [ids, setIds] = useState(chosen);
  return (
    <Dialog title={t("choose")} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" disabled={ids.length === 0} onClick={() => onChosen(all.filter(({ id }) => ids.includes(id)).map(({ id }) => id))}>{t("show")}</Button></>}>
      <ul className="grid gap-1">{all.map(({ id, name, hasGraph }) => (
        <li key={id}><label className={cn("flex min-h-11 items-center gap-3 text-control", hasGraph === false ? "text-muted" : "cursor-pointer")}>
          <Checkbox checked={ids.includes(id)} disabled={hasGraph === false && !ids.includes(id)} onCheckedChange={(on) => setIds(on === true ? [...ids, id] : ids.filter((one) => one !== id))} />
          <span className="min-w-0 break-words">{name}{hasGraph === false && <span className="block text-caption">{t("noGraph")}</span>}</span>
        </label></li>
      ))}</ul>
    </Dialog>
  );
}
