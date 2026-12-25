"use client";

import Link from "next/link";
import classNames from "classnames";
import { ReactNode } from "react";

interface NavbarIconLinkProps {
  text: string;
  icon: ReactNode;
  link: string;
  /** The page that is open. One item at a time is. */
  isActive: boolean;
  /** One of its sub pages is open: coloured like it, but not filled. */
  isOpen?: boolean;
  external?: boolean;
  collapsed?: boolean;
  onClick?: () => void;
}

export default function NavbarIconLink({
  text,
  icon,
  link,
  isActive,
  isOpen = false,
  external,
  collapsed = false,
  onClick,
}: NavbarIconLinkProps) {
  const classes = classNames(
    "flex items-center gap-[10px] rounded-[6px] px-3 py-2 text-[14px] transition-colors",
    // Inside the item, so that it never covers a neighbour.
    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#BC9BFF]",
    {
      "font-medium": isActive || isOpen,
      "hover:bg-[rgba(255,255,255,0.06)]": !isActive,
      "justify-center": collapsed,
    }
  );

  // Literal hex on active to bypass Tailwind v4 @theme HMR edge cases that
  // were rendering the active nav item text as black.
  const linkStyle: React.CSSProperties = isActive
    ? { background: "rgba(188,155,255,0.20)", color: "#BC9BFF", textDecoration: "none" }
    : { color: isOpen ? "#BC9BFF" : "rgba(237,236,234,0.7)", textDecoration: "none" };

  return (
    <Link
      href={link}
      className={classes}
      style={linkStyle}
      title={collapsed ? text : undefined}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      aria-current={isActive ? "page" : undefined}
      onClick={onClick}
    >
      {icon}
      {!collapsed && text}
    </Link>
  );
}
