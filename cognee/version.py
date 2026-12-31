import importlib.metadata
import os
from contextlib import suppress
from pathlib import Path


def get_cognee_version() -> str:
    """The version of the cognee that runs.

    - An image built from a release tag: the tag without its ``v``, e.g. ``1.6.19-fork.6``.
      The build puts the tag into ``COGNEE_RELEASE`` (see the Dockerfile).
    - A checkout, or an image built from one without a tag: the version of the
      pyproject.toml beside the package, marked with ``-local``.
    - An installed package: the version of the package.
    """
    if release := os.environ.get("COGNEE_RELEASE"):
        return release.removeprefix("v")
    with (
        suppress(FileNotFoundError, StopIteration),
        open(
            os.path.join(Path(__file__).parent.parent, "pyproject.toml"), encoding="utf-8"
        ) as pyproject_toml,
    ):
        version = (
            next(line for line in pyproject_toml if line.startswith("version"))
            .split("=")[1]
            .strip("'\"\n ")
        )
        # Mark the version as a local Cognee library by appending “-dev”
        return f"{version}-local"
    try:
        return importlib.metadata.version("cognee")
    except importlib.metadata.PackageNotFoundError:
        return "unknown"
