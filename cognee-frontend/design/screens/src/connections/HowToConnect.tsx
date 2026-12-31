import { Button, cn, Notice } from "@cognee-ui/core";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { CopyField, CopyText } from "./parts";
import type { Connections } from "./types";

const settings = (address: string, key: string | null) => JSON.stringify({ mcpServers: { cognee: { type: "http", url: address, ...(key && { headers: { Authorization: `Bearer ${key}` } }) } } }, null, 2);

/** How a tool learns of this server. Nothing in it belongs to one tool, so that nothing goes out of date with one. */
export function HowToConnect({ data: { address, methods } }: { data: Connections }) {
  const t = useTranslations("connections"), x = useTranslations("connections.how"), [wish, setWish] = useState<"browser" | "key">("browser");
  const ways = (["browser", "key"] as const).filter((one) => methods[one].on), way = ways.find((one) => one === wish) ?? ways[0];
  // The key itself is never here: it is shown once, where it is made.
  const key = way === "key" ? `<${x("yourKey")}>` : null;
  return (
    <section aria-label={x("title")} className="grid grid-cols-1 gap-3 rounded-card border border-line bg-surface p-4 sm:p-5">
      <div><h2 className="text-heading">{x("title")}</h2>{address && way && <p className="mt-0.5 max-w-prose text-control text-muted">{x("note")}</p>}</div>
      {!address ? <Notice tone="warning">{t("noAddress")}</Notice> : !way ? <Notice tone="info">{x("noWay")}</Notice> : (
        <div className="grid grid-cols-1 gap-5">
          {ways.length > 1 && <div role="group" aria-label={x("way")} className="flex flex-wrap gap-2">{ways.map((one) => <Button key={one} aria-pressed={one === way} className={cn(one === way && "border-primary bg-selected text-on-selected")} onClick={() => setWish(one)}>{t(`methods.${one}`)}</Button>)}</div>}
          <ol className="grid grid-cols-1 gap-4 [counter-reset:step]">
            <Step><p>{x("addServer")}</p><CopyField label={t("address")} value={address} /></Step>
            {key ? <Step><p>{x("replaceKey", { add: t("add") })}</p></Step> : <><Step><p>{t("browserSteps.signIn")}</p></Step><Step><p>{t("browserSteps.allow")}</p></Step></>}
          </ol>
          <div className="grid grid-cols-1 gap-5 border-t border-line pt-4 lg:grid-cols-2">
            <div className="grid grid-cols-1 content-start gap-2"><h3 className="text-control font-semibold">{x("askTitle")}</h3><p className="text-control text-muted">{x("askNote")}</p><CopyText label={x("askTitle")} value={x(key ? "askWithKey" : "askText", { address })} /></div>
            <div className="grid grid-cols-1 content-start gap-2"><h3 className="text-control font-semibold">{x("fileTitle")}</h3><p className="text-control text-muted">{x("fileNote")}</p><CopyText code label={x("settings")} value={settings(address, key)} /></div>
          </div>
        </div>
      )}
    </section>
  );
}

function Step({ children }: { children: ReactNode }) {
  return <li className="flex gap-3 [counter-increment:step]"><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-sunken text-caption font-semibold before:content-[counter(step)]" /><div className="grid min-w-0 flex-1 grid-cols-1 gap-2 text-control">{children}</div></li>;
}
