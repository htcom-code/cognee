"""The news: a well-formed file, and nothing newer than the version that runs."""

import json
import re
from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from cognee.api.v1.news.routers import get_news_router
from cognee.modules.news.releases import RELEASES_FILE, get_news, read_releases, version_order
from cognee.modules.users.methods import get_authenticated_user
from cognee.version import get_cognee_version

ENTRIES = json.loads(RELEASES_FILE.read_text(encoding="utf-8"))


def _runs(monkeypatch, tag: str) -> None:
    monkeypatch.setenv("COGNEE_RELEASE", tag)


@pytest.mark.parametrize("entry", ENTRIES, ids=lambda entry: entry["version"])
def test_an_entry_is_well_formed(entry):
    assert set(entry) == {"version", "on", "added", "fixed"}
    assert re.fullmatch(r"\d+\.\d+\.\d+-fork\.\d+", entry["version"])
    assert date.fromisoformat(entry["on"]).isoformat() == entry["on"]
    texts = entry["added"] + entry["fixed"]
    assert texts
    for text in texts:
        assert set(text) == {"ko", "en"}
        assert re.search("[가-힣]", text["ko"]) and text["ko"].endswith("니다.")
        assert text["en"].endswith(".") and not re.search("[가-힣]", text["en"])
        for sentence in text.values():
            assert sentence == sentence.strip()
            assert not re.search(r"#\d", sentence), "no issue numbers"


def test_the_newest_is_first_and_each_is_there_once():
    versions = [version_order(entry["version"]) for entry in ENTRIES]
    assert versions == sorted(set(versions), reverse=True)
    days = [entry["on"] for entry in ENTRIES]
    assert days == sorted(days, reverse=True)


def test_versions_are_compared_as_numbers():
    ascending = ["1.6.9-fork.12", "1.6.19-fork.2", "1.6.19-fork.10", "1.6.19-local", "1.7.0-fork.1"]
    assert sorted(ascending, key=version_order) == ascending
    with pytest.raises(ValueError):
        version_order("unknown")


def test_a_release_says_its_tag_and_leaves_out_newer_ones(monkeypatch):
    _runs(monkeypatch, "v1.6.19-fork.4")
    news = get_news()
    assert news.running == "1.6.19-fork.4"
    assert [release.version for release in news.releases] == [
        f"1.6.19-fork.{number}" for number in (4, 3, 2, 1)
    ]


@pytest.mark.parametrize("empty", [None, ""])
def test_a_build_without_a_tag_does_not_look_like_a_release(monkeypatch, empty):
    """An image built without the argument has the variable, empty."""
    if empty is None:
        monkeypatch.delenv("COGNEE_RELEASE", raising=False)
    else:
        _runs(monkeypatch, empty)
    assert re.fullmatch(r"\d+\.\d+\.\d+-local", get_cognee_version())
    assert get_news().releases == read_releases()


def test_the_route(monkeypatch):
    _runs(monkeypatch, "v1.6.19-fork.1")
    app = FastAPI()
    app.include_router(get_news_router(), prefix="/api/v1/news")
    app.dependency_overrides[get_authenticated_user] = lambda: None
    answer = TestClient(app).get("/api/v1/news")
    assert answer.status_code == 200
    assert answer.json() == {"running": "1.6.19-fork.1", "releases": ENTRIES[-1:]}


def test_the_ui_of_a_release_is_the_one_of_its_upstream_version(monkeypatch):
    from cognee.api.v1.ui.ui import get_frontend_download_info

    _runs(monkeypatch, "v1.6.19-fork.6")
    address, version = get_frontend_download_info()
    assert address.endswith("/v1.6.19.zip")
    assert version == "1.6.19-fork.6"
