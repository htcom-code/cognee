"""What is new for the people who use this server, release by release.

The texts are written by hand in ``releases.json``, one entry for each tag (see
``.github/docs/release.md``).
"""

import re
from datetime import date
from functools import cache
from pathlib import Path

from pydantic import BaseModel, TypeAdapter

from cognee.version import get_cognee_version

RELEASES_FILE = Path(__file__).parent / "releases.json"
_VERSION = re.compile(r"(\d+)\.(\d+)\.(\d+)(?:-fork\.(\d+))?")


class Text(BaseModel):
    """One sentence in every language of the web UI."""

    ko: str
    en: str


class Release(BaseModel):
    """What came with one version."""

    version: str
    on: date
    added: list[Text]
    fixed: list[Text]


class News(BaseModel):
    """The version that runs, and the releases up to it, newest first."""

    running: str
    releases: list[Release]


@cache
def read_releases() -> list[Release]:
    """Every entry of the file, in its order: newest first."""
    return TypeAdapter(list[Release]).validate_json(RELEASES_FILE.read_bytes())


def version_order(version: str) -> tuple[float, ...]:
    """Sorts versions by age.

    A build without a fork number (``1.6.19-local``) comes after all fork releases of its
    version: it is made from a checkout, whose file tells what the checkout has.
    """
    match = _VERSION.match(version)
    if match is None:
        raise ValueError(f"Not a version of cognee: {version!r}")
    major, minor, patch, fork = match.groups()
    return int(major), int(minor), int(patch), float("inf") if fork is None else int(fork)


def get_news() -> News:
    """The news up to the version that runs. A newer entry is left out."""
    running = get_cognee_version()
    newest = version_order(running)
    return News(
        running=running,
        releases=[one for one in read_releases() if version_order(one.version) <= newest],
    )
