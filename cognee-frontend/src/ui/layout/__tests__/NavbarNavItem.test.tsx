import { render, screen } from "@testing-library/react";
import NavbarNavItem, { type NavItem } from "../Navbar/NavbarNavItem";

const icon = ({ active }: { active: boolean }) => <i data-testid={active ? "accent-icon" : "plain-icon"} />;
const SETTINGS: NavItem = {
  text: "settings", link: "/settings", icon,
  children: [{ text: "teamSettings", link: "/settings/team", icon }, { text: "mcpSettings", link: "/settings/mcp", icon }],
};
// Its sub pages do not live below its own address.
const DATASETS: NavItem = { text: "datasets", link: "/datasets", icon, children: [{ text: "sessions", link: "/sessions", icon }] };

function open(item: NavItem, pathname: string, railed = false): void {
  render(<NavbarNavItem item={item} pathname={pathname} railed={railed} isLocked={() => false} />);
}
const link = (name: string) => screen.getByRole("link", { name });
const filled = () => screen.getAllByRole("link").filter((item) => item.style.background !== "").map((item) => item.getAttribute("href"));

it.each([
  [SETTINGS, "/settings/team", "/settings/team"],
  [SETTINGS, "/settings", "/settings"],
  [DATASETS, "/sessions", "/sessions"],
  [DATASETS, "/datasets/ds-1", "/datasets"],
])("fills one item only: the page that is open (%#)", (item, pathname, expected) => {
  open(item, pathname);
  expect(filled()).toEqual([expected]);
  expect(screen.getAllByRole("link", { current: "page" }).map((entry) => entry.getAttribute("href"))).toEqual([expected]);
});

it("colours the parent of the open page without filling it", () => {
  open(SETTINGS, "/settings/mcp");
  expect(link("Settings")).toHaveStyle({ color: "#BC9BFF" });
  expect(link("Settings").querySelector("[data-testid=accent-icon]")).toBeInTheDocument();
  expect(link("Team")).not.toHaveStyle({ color: "#BC9BFF" });
});

it("fills one item in the narrow menu too", () => {
  open(SETTINGS, "/settings/team", true);
  expect(filled()).toEqual(["/settings/team"]);
});

it("keeps the sub menu apart, and the focus ring inside each item", () => {
  open(SETTINGS, "/settings/team");
  expect(link("Team").parentElement).toHaveClass("gap-1");
  for (const item of screen.getAllByRole("link")) {
    expect(item).toHaveClass("focus-visible:outline-2", "focus-visible:-outline-offset-2");
  }
});
