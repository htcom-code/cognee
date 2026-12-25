export const dynamic = "force-dynamic";

import TeamWidget from "../elements/TeamWidget";
import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="team"><TeamWidget /></SettingsSection>;
}
