import isCloudEnvironment from "@/utils/isCloudEnvironment";
import CallLog from "./CallLog";
import CloudActivityNotice from "./CloudActivityNotice";

export default function Page() {
  return isCloudEnvironment() ? <CloudActivityNotice /> : <CallLog />;
}
