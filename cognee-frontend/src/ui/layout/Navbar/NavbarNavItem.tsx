"use client";

import { useTranslations } from "next-intl";
import type en from "@/i18n/messages/en.json";
import NavbarIconLink from "./NavbarIconLink";
import type { ReactNode } from "react";

/** A label, by its key in the messages. */
export type NavText = keyof typeof en["navigation"];

export interface NavItem {
  text: NavText;
  link: string;
  icon: (props: { active: boolean }) => ReactNode;
  /** What waits there for a decision; nothing is shown for none. */
  count?: number;
  /** Sub-pages rendered indented under this item while its subtree is active. */
  children?: NavItem[];
}

interface NavbarNavItemProps {
  item: NavItem;
  pathname: string;
  railed: boolean;
  isLocked: (link: string) => boolean;
}

function matches(pathname: string, link: string): boolean {
  return pathname === link || pathname.startsWith(link + "/");
}

export default function NavbarNavItem({ item, pathname, railed, isLocked }: NavbarNavItemProps): React.JSX.Element {
  const t = useTranslations("navigation");
  const text = t(item.text);
  const children = item.children ?? [];
  const childIsOpen = children.some((child) => matches(pathname, child.link));
  const isActive = matches(pathname, item.link) && !childIsOpen;
  // A submenu stays collapsed until the user is inside the parent's subtree —
  // its children only add depth once they are one click away anyway.
  const expanded = isActive || childIsOpen;

  if (isLocked(item.link)) {
    return (
      <div
        title={railed ? t("lockedItem", { item: text }) : t("locked")}
        className={`flex items-center gap-[10px] rounded-[6px] px-3 py-2 text-[14px] ${railed ? "justify-center" : ""}`}
        style={{ color: "rgba(237,236,234,0.3)", cursor: "not-allowed", userSelect: "none" }}
        aria-disabled="true"
      >
        {item.icon({ active: false })}
        {!railed && text}
      </div>
    );
  }

  return (
    <>
      <NavbarIconLink
        text={item.count ? `${text} (${item.count})` : text}
        link={item.link}
        isActive={isActive}
        isOpen={childIsOpen}
        collapsed={railed}
        icon={item.icon({ active: isActive || childIsOpen })}
      />
      {expanded && children.length > 0 && (
        <div className="flex flex-col gap-1" style={railed ? undefined : { paddingLeft: 14 }}>
          {children.map((child) => (
            <NavbarNavItem key={child.link} item={child} pathname={pathname} railed={railed} isLocked={isLocked} />
          ))}
        </div>
      )}
    </>
  );
}
