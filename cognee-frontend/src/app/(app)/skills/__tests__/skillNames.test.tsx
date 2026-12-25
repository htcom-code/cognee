import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CogneeInstance } from "@/modules/instances/types";
import getSkill from "@/modules/skills/getSkill";
import getSkills from "@/modules/skills/getSkills";
import rememberSkill from "@/modules/skills/rememberSkill";
import type { Skill } from "@/modules/skills/types";
import SkillShareModal from "../SkillShareModal";
import SkillUploadModal from "../SkillUploadModal";

jest.mock("@/modules/skills/getSkill");
jest.mock("@/modules/skills/getSkills");
jest.mock("@/modules/skills/rememberSkill", () => ({
  __esModule: true,
  ...jest.requireActual("@/modules/skills/rememberSkill"),
  default: jest.fn(),
}));

const remember = jest.mocked(rememberSkill);
const instance = {} as CogneeInstance;
const datasets = [{ id: "d1", name: "Docs" }];
const refusal = "The skill name needs at least one letter or digit.";

beforeEach(() => {
  remember.mockReset().mockRejectedValue(new Error("stop here"));
  jest.mocked(getSkills).mockReset().mockResolvedValue([]);
});

function addSkill(name: string) {
  render(
    <SkillUploadModal isOpen onClose={jest.fn()} datasets={datasets} instance={instance} onUploaded={jest.fn()} />,
  );
  const [nameInput, content] = screen.getAllByRole("textbox");
  fireEvent.change(nameInput, { target: { value: name } });
  fireEvent.change(content, { target: { value: "# Steps" } });
  fireEvent.click(screen.getByRole("checkbox"));
  const buttons = screen.getAllByRole("button");
  fireEvent.click(buttons[buttons.length - 1]);
}

const uploads = "/tmp/cognee-skills-0123456789abcdef";

function storedSkill(name: string, sourceDir = `${uploads}/${name}`) {
  jest.mocked(getSkills).mockResolvedValue([{ name, sourceDir } as Skill]);
}

async function shareSkill(name: string) {
  const skill = { id: "s1", name, datasetScope: [], tags: [], declaredTools: [] } as unknown as Skill;
  jest.mocked(getSkill).mockResolvedValue(skill);
  render(
    <SkillShareModal isOpen onClose={jest.fn()} skill={skill} sourceDatasetId="d0" datasets={datasets} instance={instance} onShared={jest.fn()} />,
  );
  fireEvent.click(screen.getByRole("checkbox"));
  const buttons = screen.getAllByRole("button");
  const submit = buttons[buttons.length - 1];
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

describe.each([
  ["adding", async (name: string) => addSkill(name)],
  ["sharing", shareSkill],
])("%s a skill", (_, submit) => {
  it("sends a Korean name as typed", async () => {
    await submit("회의록 정리");
    await waitFor(() => expect(remember).toHaveBeenCalledTimes(1));
    expect(remember.mock.calls[0][1]).toBe("회의록-정리");
  });

  it("refuses a name without a letter or digit", async () => {
    await submit("!!!");
    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(remember).not.toHaveBeenCalled();
  });

  it.each(["NFC", "NFD"])("asks before replacing a skill stored in %s form", async (form) => {
    storedSkill("회의록".normalize(form));
    await submit("회의록");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Docs: its content will be replaced.");
    expect(remember).not.toHaveBeenCalled();
    expect(getSkills).toHaveBeenCalledWith(instance, "d1", true);

    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(remember).toHaveBeenCalledTimes(1));
    expect(remember.mock.calls[0].slice(0, 2)).toEqual(["d1", "회의록"]);
  });

  it("keeps the stored skill and the choices on going back", async () => {
    storedSkill("회의록");
    await submit("회의록");
    await screen.findByRole("alertdialog");
    expect(screen.getByRole("checkbox")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Go back" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeEnabled();
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(remember).not.toHaveBeenCalled();
  });

  it("says when the stored skill stays because it came from another folder", async () => {
    storedSkill("회의록", "/srv/skills/회의록");
    await submit("회의록");

    expect(await screen.findByRole("alertdialog")).toHaveTextContent("a second one with this name will be added");
    expect(screen.getByRole("button", { name: "Add anyway" })).toBeInTheDocument();
  });

  it("does not ask about a skill with another name", async () => {
    storedSkill("코드-리뷰");
    await submit("회의록");
    await waitFor(() => expect(remember).toHaveBeenCalledTimes(1));
  });

  it("adds nothing when the check fails", async () => {
    jest.mocked(getSkills).mockRejectedValue(new Error("down"));
    await submit("회의록");
    expect(await screen.findByText(/nothing was added/)).toBeInTheDocument();
    expect(remember).not.toHaveBeenCalled();
  });
});

it("keeps what was typed when the person goes back", async () => {
  storedSkill("회의록");
  addSkill("회의록");
  fireEvent.click(await screen.findByRole("button", { name: "Go back" }));

  const [nameInput, content] = screen.getAllByRole("textbox");
  expect(nameInput).toHaveValue("회의록");
  expect(content).toHaveValue("# Steps");
});
