export const dynamic = "force-dynamic";

import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";
import TeamsWidget from "../elements/TeamsWidget";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="team"><TeamsWidget /></SettingsSection>;
}
