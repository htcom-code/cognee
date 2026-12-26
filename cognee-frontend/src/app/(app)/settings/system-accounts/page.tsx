export const dynamic = "force-dynamic";

import AccountsWidget from "../elements/AccountsWidget";
import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="accounts"><AccountsWidget /></SettingsSection>;
}
