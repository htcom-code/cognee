import { Loading } from "@cognee-ui/core";
import { useEffect, useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";
import type { AllThingsProps } from "./all/AllThings";
import { GraphTrouble } from "./parts";

/** What draws and places thousands of things is brought only when somebody looks at all of them. */
export function LoadAll(props: AllThingsProps) {
  const t = useTranslations("graph"), [All, setAll] = useState<ComponentType<AllThingsProps> | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  useEffect(() => {
    let here = true;
    import("./all/AllThings").then(({ AllThings }) => { if (here) setAll(() => AllThings); }, () => { if (here) setFailed(true); });
    return () => { here = false; };
  }, [turn]);
  return failed ? <GraphTrouble problem="offline" retry={() => { setFailed(false); setTurn(turn + 1); }} /> : All ? <All {...props} /> : <Loading>{t("loading")}</Loading>;
}
