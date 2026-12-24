import { useTranslations } from "next-intl";

export default function ProcessingBadge({ completed }: { completed?: boolean }) {
  const t = useTranslations("datasets.badge");
  if (completed === undefined) return null;
  return <span style={{ fontSize: 11, whiteSpace: "nowrap", color: completed ? "#86EFAC" : "#FCD34D" }} title={completed ? t("readyHint") : t("notReadyHint")}>
    {completed ? t("ready") : t("notReady")}
  </span>;
}
