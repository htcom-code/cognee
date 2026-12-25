"""A skill is found by name whichever Unicode form it was stored or asked for in."""

import unicodedata
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from cognee.modules.engine.models import Skill
from cognee.modules.tools import resolve_skills as module
from cognee.modules.tools.builtin.load_skill import handler
from cognee.modules.tools.context import active_skills_var


def _skill(name, dataset_id):
    return Skill(
        id=uuid4(),
        name=name,
        description="Summary",
        procedure=f"Procedure of {name}",
        dataset_scope=[str(dataset_id)],
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("stored_form", ["NFC", "NFD"])
@pytest.mark.parametrize("asked_form", ["NFC", "NFD"])
async def test_skill_is_found_in_either_form(monkeypatch, stored_form, asked_form):
    dataset_id = uuid4()
    wanted = _skill(unicodedata.normalize(stored_form, "회의록"), dataset_id)
    other = _skill("코드-리뷰", dataset_id)
    monkeypatch.setattr(module, "_load_skill_nodes", AsyncMock(return_value=[other, wanted]))

    found = await module.find_skill_by_name(
        unicodedata.normalize(asked_form, "회의록"), dataset_id=dataset_id
    )

    assert found is wanted


@pytest.mark.asyncio
async def test_load_skill_accepts_a_decomposed_name():
    skill = _skill("회의록", uuid4())
    token = active_skills_var.set({"회의록": skill})
    try:
        body = await handler({"name": unicodedata.normalize("NFD", "회의록")})
    finally:
        active_skills_var.reset(token)

    assert "Procedure of 회의록" in body
