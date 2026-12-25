"""Exercise skill uploads through remember() with real files and no external stores."""

import importlib
import os
import unicodedata
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import UploadFile

from cognee.modules.engine.models import Skill

remember_module = importlib.import_module("cognee.api.v1.remember.remember")


@pytest.fixture
def upload_root(tmp_path, monkeypatch, stub_dataset_context):
    root = tmp_path / "skills"
    user = SimpleNamespace(id=uuid4())
    dataset = SimpleNamespace(id=uuid4(), name="skills")
    monkeypatch.setattr(remember_module, "_skill_materialize_root", lambda _: root)
    monkeypatch.setattr(
        remember_module,
        "resolve_authorized_user_datasets",
        AsyncMock(return_value=(user, [dataset])),
    )
    monkeypatch.setattr("cognee.modules.migrations.startup.run_migrations_and_block", AsyncMock())
    monkeypatch.setattr("cognee.modules.engine.operations.setup.setup", AsyncMock())
    monkeypatch.setattr("cognee.modules.tools.ingest_skills.add_data_points", AsyncMock())
    return root


def _upload(filename):
    return UploadFile(file=BytesIO(b"# Review the changes"), filename=filename)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "filename",
    [
        r"C:\docs\SKILL.md",
        "C:/docs/SKILL.md",
        "C:SKILL.md",
        r"\\server\share\SKILL.md",
        r"\docs\SKILL.md",
        "/docs/SKILL.md",
        "../SKILL.md",
        r"docs\..\SKILL.md",
        "docs/SKILL.md:stream",
        ".",
    ],
)
async def test_invalid_name_rejects_batch_before_staging(upload_root, filename):
    first = _upload("review/SKILL.md")
    first.read = AsyncMock(side_effect=AssertionError("Read before validating the batch"))
    with pytest.raises(ValueError, match="Invalid skill filename"):
        await remember_module.remember([first, _upload(filename)], content_type="skills")

    assert not upload_root.exists()


@pytest.mark.asyncio
@pytest.mark.parametrize("link_name", ["", "docs"])
async def test_skill_upload_rejects_symlink_outside_root(upload_root, tmp_path, link_name):
    link = upload_root / link_name
    link.parent.mkdir(exist_ok=True)
    outside = tmp_path / "skills-other"
    outside.mkdir()
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError as error:
        if getattr(error, "winerror", None) == 1314:
            pytest.skip("Creating symlinks requires Windows developer mode or privileges")
        raise

    with pytest.raises(ValueError, match="Invalid skill filename"):
        await remember_module.remember(_upload("docs/review/SKILL.md"), content_type="skills")

    assert not list(outside.iterdir())


@pytest.mark.asyncio
async def test_skill_upload_preserves_nested_skill_names(upload_root):
    uploads = [_upload("tools/review/SKILL.md"), _upload(r"tools\lint\SKILL.md")]
    result = await remember_module.remember(uploads, content_type="skills")

    assert {item["name"] for item in result.items} == {"review", "lint"}
    assert not upload_root.exists()


@pytest.mark.asyncio
@pytest.mark.parametrize("filename", ["SKILL.md", None])
async def test_single_skill_upload_at_root(upload_root, filename):
    result = await remember_module.remember(_upload(filename), content_type="skills")

    assert [item["name"] for item in result.items] == [upload_root.name]
    assert not upload_root.exists()


async def _remember_inline(skill_name):
    return await remember_module.remember(
        "", content_type="skills", skills_text="# Review the changes", skill_name=skill_name
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("skill_name", ["..", ".", "/", "../", "docs/..", "../../..", "/.."])
async def test_inline_skill_refuses_an_invalid_name(upload_root, tmp_path, skill_name):
    with pytest.raises(ValueError, match="Invalid skill filename"):
        await _remember_inline(skill_name)

    assert not list(tmp_path.rglob("SKILL.md"))


@pytest.mark.asyncio
@pytest.mark.parametrize("link_name", ["", "review"])
async def test_inline_skill_refuses_a_symlink_outside_root(upload_root, tmp_path, link_name):
    link = upload_root / link_name
    link.parent.mkdir(exist_ok=True)
    outside = tmp_path / "skills-other"
    outside.mkdir()
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError as error:
        if getattr(error, "winerror", None) == 1314:
            pytest.skip("Creating symlinks requires Windows developer mode or privileges")
        raise

    with pytest.raises(ValueError, match="Invalid skill filename"):
        await _remember_inline("review")

    assert not list(outside.iterdir())


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("skill_name", "stored_name"),
    [
        ("/etc/review", "review"),
        ("../../review", "review"),
        ("%2e%2e%2freview", "%2e%2e%2freview"),
        pytest.param(
            r"..\..\review",
            r"..\..\review",
            marks=pytest.mark.skipif(os.sep == "\\", reason="A separator on Windows"),
        ),
        ("회의록 정리", "회의록 정리"),
        (unicodedata.normalize("NFD", "회의록"), "회의록"),
        (None, "skill"),
        ("  ", "skill"),
    ],
)
async def test_inline_skill_name_is_stored_as_given(upload_root, tmp_path, skill_name, stored_name):
    written = []
    ingest = importlib.import_module("cognee.modules.tools.ingest_skills")

    async def capture(skills, **_):
        written.extend(tmp_path.rglob("SKILL.md"))

    ingest.add_data_points.side_effect = capture
    result = await _remember_inline(skill_name)

    assert [item["name"] for item in result.items] == [stored_name]
    assert written == [upload_root / stored_name / "SKILL.md"]


@pytest.mark.asyncio
async def test_uploaded_korean_names_stay_apart_and_are_composed(upload_root):
    decomposed = unicodedata.normalize("NFD", "회의록-정리")
    uploads = [_upload(f"{decomposed}/SKILL.md"), _upload("코드-리뷰/SKILL.md")]
    result = await remember_module.remember(uploads, content_type="skills")

    assert {item["name"] for item in result.items} == {"회의록-정리", "코드-리뷰"}


@pytest.mark.asyncio
@pytest.mark.parametrize("upload_form", ["NFC", "NFD"])
async def test_uploading_a_skill_stored_decomposed_updates_it(
    upload_root, monkeypatch, upload_form
):
    ingest = importlib.import_module("cognee.modules.tools.ingest_skills")
    folder = unicodedata.normalize("NFD", "회의록")
    _, [dataset] = remember_module.resolve_authorized_user_datasets.return_value
    stored = Skill(
        id=uuid4(),
        name=folder,
        description="Old",
        procedure="Old",
        source_dir=str(upload_root.resolve() / folder),
        dataset_scope=[str(dataset.id)],
    )
    monkeypatch.setattr(ingest, "_load_skill_nodes", AsyncMock(return_value=[stored]))

    name = unicodedata.normalize(upload_form, "회의록")
    await remember_module.remember(_upload(f"{name}/SKILL.md"), content_type="skills")

    [skill] = ingest.add_data_points.await_args.args[0]
    assert skill.id == stored.id
    assert skill.name == "회의록"


@pytest.mark.asyncio
async def test_local_skill_folder_refuses_a_link_to_a_file_outside(upload_root, tmp_path):
    outside = tmp_path / "outside.md"
    outside.write_text("# Not a skill of this folder")
    skill_dir = tmp_path / "local" / "review"
    skill_dir.mkdir(parents=True)
    try:
        (skill_dir / "SKILL.md").symlink_to(outside)
    except OSError as error:
        if getattr(error, "winerror", None) == 1314:
            pytest.skip("Creating symlinks requires Windows developer mode or privileges")
        raise

    with pytest.raises(ValueError, match="outside the allowed base directory"):
        await remember_module.remember(str(tmp_path / "local"), content_type="skills")


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ["/etc", "../../../../../../../../../../etc"])
async def test_local_skill_folder_refuses_a_path_outside_the_roots(upload_root, source):
    with pytest.raises(PermissionError, match="Skill source must be under"):
        await remember_module.remember(source, content_type="skills")
