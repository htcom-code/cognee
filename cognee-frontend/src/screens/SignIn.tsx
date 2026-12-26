"use client";

import { ProfilePage, SignInPages } from "@cognee-ui/screens";
import { profileServer, signInServer } from "./servers/sign-in";

export const SignInScreen = () => <SignInPages server={signInServer} />;
export const ProfileScreen = () => <ProfilePage server={profileServer} />;
