export const dynamic = "force-dynamic";

import LlmWidget from "../elements/LlmWidget";
import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="llm"><LlmWidget /></SettingsSection>;
}
