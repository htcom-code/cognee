"use client";

import { ProfilePage, SignInPages, SignOutPage } from "@cognee-ui/screens";
import loadPage from "@/utils/loadPage";
import { profileServer, signInServer, signOutServer } from "./servers/sign-in";

export const SignInScreen = () => <SignInPages server={signInServer} />;
export const SignOutScreen = () => <SignOutPage server={signOutServer} onDone={() => loadPage("/sign-in")} />;
export const ProfileScreen = () => <ProfilePage server={profileServer} />;
