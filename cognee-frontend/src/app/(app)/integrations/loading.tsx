import { useTranslations } from "next-intl";
import PageLoading from "@/ui/elements/PageLoading";
export default function Loading() {
  const tNav = useTranslations("navigation");
  return <PageLoading name={tNav("integrations")} />;
}
