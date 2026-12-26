"use client";

import { LoginSettingsPage } from "@cognee-ui/screens";
import { loginSettingsServer } from "./servers/login-settings";

export const LoginSettingsScreen = () => <LoginSettingsPage server={loginSettingsServer} />;
