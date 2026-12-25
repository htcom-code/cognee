export const dynamic = "force-dynamic";

import McpWidget from "../elements/McpWidget";
import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="mcp"><McpWidget /></SettingsSection>;
}
