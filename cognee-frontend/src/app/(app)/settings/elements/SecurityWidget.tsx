"use client";

import { useTranslations } from "next-intl";
import { withBasePath } from "@/utils/withBasePath";
import { trackPageEvent } from "@/modules/analytics";
import isCloudEnvironment from "@/utils/isCloudEnvironment";
import styles from "../SettingsPage.module.css";

export default function SecurityWidget() {
  const t = useTranslations("settings.security");
  const cloud = isCloudEnvironment();

  return (
    <section className={styles.card} aria-labelledby="security-heading">
      <h2 id="security-heading">{t("title")}</h2>
      <p className={styles.subtitle}>{t("subtitle")}</p>
      <div className={styles.section}>
        <h3 className={styles.label}>{t("password")}</h3>
        <p className={styles.subtitle}>
          {cloud
            ? "Your password is managed by your authentication provider."
            : t("passwordNote")}
        </p>
      </div>
      <div className={styles.section}>
        <h3 className={styles.label}>{t("session")}</h3>
        <p className={styles.subtitle}>{t("sessionNote")}</p>
        <a
          href={withBasePath(cloud ? "/api/signout" : "/local-signout")}
          className={styles.logout}
          onClick={() => trackPageEvent({ pageName: "Settings", eventName: "sign_out" })}
        >
          {t("logOut")}
        </a>
      </div>
    </section>
  );
}
