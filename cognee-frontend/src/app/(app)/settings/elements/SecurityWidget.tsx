"use client";

import { withBasePath } from "@/utils/withBasePath";
import { trackPageEvent } from "@/modules/analytics";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import styles from "../SettingsPage.module.css";

export default function SecurityWidget() {
  const cloud = isCloudEnvironment();

  return (
    <section className={styles.card} aria-labelledby="security-heading">
      <h2 id="security-heading">Security</h2>
      <p className={styles.subtitle}>Manage your account security and session</p>
      <div className={styles.section}>
        <h3 className={styles.label}>Password</h3>
        <p className={styles.subtitle}>
          {cloud
            ? "Your password is managed by your authentication provider."
            : "An account that signs in with Google or GitHub has no password here."}
        </p>
      </div>
      <div className={styles.section}>
        <h3 className={styles.label}>Session</h3>
        <p className={styles.subtitle}>Sign out of your account on this device.</p>
        <a
          href={withBasePath(cloud ? "/api/signout" : "/local-signout")}
          className={styles.logout}
          onClick={() => trackPageEvent({ pageName: "Settings", eventName: "sign_out" })}
        >
          Log out
        </a>
      </div>
    </section>
  );
}
