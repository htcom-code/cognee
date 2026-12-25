export const dynamic = "force-dynamic";

import MembersWidget from "../elements/MembersWidget";
import selfHostedOnly from "../elements/selfHostedOnly";
import SettingsSection from "../elements/SettingsSection";

export default function Page() {
  selfHostedOnly();
  return <SettingsSection section="members"><MembersWidget /></SettingsSection>;
}
