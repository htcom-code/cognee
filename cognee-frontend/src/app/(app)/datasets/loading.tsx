import { useTranslations } from "next-intl";
import PageLoading from "@/ui/elements/PageLoading";
export default function Loading() { return <PageLoading name={useTranslations("datasets")("title")} />; }
