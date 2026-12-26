import { ModelScreen } from "@/screens/Methods";

export default async function ModelPage({ params }: { params: Promise<{ id: string }> }) {
  return <ModelScreen modelId={(await params).id} />;
}
