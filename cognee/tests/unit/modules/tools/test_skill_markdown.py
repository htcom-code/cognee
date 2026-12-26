"""The SKILL.md of a stored skill, and the list of what a dataset has."""

from importlib import import_module
from uuid import uuid4

import pytest

from cognee.modules.engine.models import Skill
from cognee.modules.tools.skill_parser import parse_skill_file, skill_markdown

list_module = import_module("cognee.api.v1.skills.list_skills")
graph_module = import_module("cognee.infrastructure.databases.graph")

WRITTEN = "---\nname: Ship check\ndescription: 배를 볼 때\nmine: kept\n---\n\n# Steps\n\nLook."


def _parsed(tmp_path, text):
    folder = tmp_path / "ship-check"
    folder.mkdir()
    (folder / "SKILL.md").write_text(text, encoding="utf-8")
    return parse_skill_file(folder / "SKILL.md")


def test_text_is_what_was_written(tmp_path):
    skill = _parsed(tmp_path, WRITTEN)
    assert skill_markdown(skill) == WRITTEN
    # An improvement changes the procedure only.
    skill.procedure = "Look twice."
    assert skill_markdown(skill).startswith("---\nname: Ship check\n")
    assert skill_markdown(skill).endswith("---\n\nLook twice.")


def test_text_without_lines_at_the_top(tmp_path):
    assert skill_markdown(_parsed(tmp_path, "Look.\n")) == "Look."


def test_text_of_a_skill_stored_before_the_lines_were_kept(tmp_path):
    old = Skill(name="a", description="배: 검사", procedure="Look.", tags=["x", "y"])
    text = skill_markdown(old)
    again = _parsed(tmp_path, text)
    assert (again.description, again.tags, again.procedure) == ("배: 검사", ["x", "y"], "Look.")


@pytest.mark.asyncio
async def test_a_graph_that_cannot_be_read_is_not_an_empty_one(monkeypatch):
    class Broken:
        async def get_graph_data(self):
            raise RuntimeError("closed")

    async def engine():
        return Broken()

    monkeypatch.setattr(graph_module, "get_graph_engine", engine)
    with pytest.raises(RuntimeError):
        await list_module.list_skills()


@pytest.mark.asyncio
async def test_list_has_only_the_skills_of_the_dataset(monkeypatch):
    dataset, elsewhere = uuid4(), uuid4()

    def node(name, kind="Skill", scope=dataset):
        return (str(uuid4()), {"name": name, "type": kind, "dataset_scope": [str(scope)]})

    class Graph:
        async def get_graph_data(self):
            return [node("b"), node("A"), node("c", scope=elsewhere), node("d", "Entity")], []

    async def engine():
        return Graph()

    async def no_owner(_dataset):
        return None

    monkeypatch.setattr(graph_module, "get_graph_engine", engine)
    monkeypatch.setattr(list_module, "_resolve_dataset_owner", no_owner)
    assert [one["name"] for one in await list_module.list_skills(dataset)] == ["A", "b"]
