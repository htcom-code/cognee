import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import getSkill from "@/modules/skills/getSkill";
import getSkills from "@/modules/skills/getSkills";
import type { Skill } from "@/modules/skills/types";
import SkillsPage from "../SkillsPage";

const mockTenant = { cogniInstance: {}, isInitializing: false };
const mockFilter = { datasets: [{ id: "d1", name: "Docs" }], selectedDataset: null };

jest.mock("@/modules/skills/getSkill");
jest.mock("@/modules/skills/getSkills");
jest.mock("@/modules/tenant/TenantProvider", () => ({ useCogniInstance: () => mockTenant }));
jest.mock("@/ui/layout/FilterContext", () => ({ useFilter: () => mockFilter }));
jest.mock("@/modules/analytics", () => ({ TrackPageView: () => null }));

const skill = {
  id: "s1", name: "회의록".normalize("NFD"), description: "", maintainer: "", tags: [], declaredTools: [], datasetScope: ["d1"], isActive: true,
} as Skill;

beforeEach(() => {
  jest.mocked(getSkills).mockResolvedValue([skill]);
});

it("shows the new content of a replaced skill after the list is read again", async () => {
  jest.mocked(getSkill).mockResolvedValueOnce({ ...skill, procedure: "old steps" });
  render(<SkillsPage />);
  fireEvent.click(await screen.findByText(skill.name));
  expect(await screen.findByText("old steps")).toBeInTheDocument();

  jest.mocked(getSkill).mockResolvedValueOnce({ ...skill, procedure: "new steps" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.queryByText("old steps")).not.toBeInTheDocument());
  fireEvent.click(screen.getByText(skill.name));

  expect(await screen.findByText("new steps")).toBeInTheDocument();
});

it("finds a skill stored in decomposed form by a composed name", async () => {
  render(<SkillsPage />);
  await screen.findByText(skill.name);
  const search = screen.getByRole("textbox");

  fireEvent.change(search, { target: { value: "회의록".normalize("NFC") } });
  expect(screen.getByText(skill.name)).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "리뷰" } });
  expect(screen.queryByText(skill.name)).not.toBeInTheDocument();
});
