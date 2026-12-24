"use client";

import AccountWidget from "./elements/AccountWidget";
import ProfileWidget from "./elements/ProfileWidget";
import SecurityWidget from "./elements/SecurityWidget";
import TeamWidget from "./elements/TeamWidget";
import { TrackPageView } from "@/modules/analytics";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import styles from "./SettingsPage.module.css";

export default function SettingsPage() {
  return (
    <div className={styles.page}>
      <TrackPageView page="Settings" />
      <header className={styles.header}>
        <h1>Settings</h1>
        <p>Manage your account and session.</p>
      </header>
      <div className={styles.grid}>
        {isCloudEnvironment() ? <ProfileWidget /> : <AccountWidget />}
        <SecurityWidget />
        {!isCloudEnvironment() && <TeamWidget />}
      </div>
    </div>
  );
}
