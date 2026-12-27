"""The git repository that the documents and graphs of every backup are committed to."""

import asyncio
import os
from pathlib import Path
from typing import Literal

from cognee.tasks.code_graph.resolve_repo import _credential_env, _run_git, read_git

PushProblem = Literal["wrong_token", "not_found", "rejected", "no_answer", "failed"]
_BRANCH = "main"
_PROTOCOLS = "https"
# Neither the settings of whoever runs the server nor a program that asks for a password take
# part. Messages in English, for ``_find_problem``.
_ENVIRONMENT = {
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_ASKPASS": "",
    "LC_ALL": "C",
    "GIT_AUTHOR_NAME": "cognee backup",
    "GIT_AUTHOR_EMAIL": "backup@cognee.invalid",
    "GIT_COMMITTER_NAME": "cognee backup",
    "GIT_COMMITTER_EMAIL": "backup@cognee.invalid",
}
# What the documents say of themselves changes nothing about how they are stored.
_ATTRIBUTES = "* -text -filter -ident -working-tree-encoding\n"

# In this order: git says of most failures that it is unable to access the address.
_PROBLEMS: tuple[tuple[PushProblem, tuple[str, ...]], ...] = (
    ("rejected", ("[rejected]", "[remote rejected]", "pre-receive hook declined")),
    (
        "wrong_token",
        ("authentication failed", "could not read username", "error: 401", "error: 403"),
    ),
    ("not_found", ("not found", "error: 404")),
    ("no_answer", ("could not resolve host", "unable to access", "failed to connect")),
)


async def _git(repository: Path, *arguments: str) -> None:
    code, errors = await _run_git(arguments, cwd=repository, env=_ENVIRONMENT)
    if code != 0:
        raise RuntimeError(f"git {arguments[0]} failed: {errors.strip()}")


async def prepare_repository(repository: Path) -> None:
    """Make it on the first backup, and free it from one that was interrupted."""
    if not (repository / ".git").is_dir():
        repository.mkdir(mode=0o700, parents=True, exist_ok=True)
        await _git(repository, "init", "--quiet", f"--initial-branch={_BRANCH}")
    (repository / ".git" / "info").mkdir(exist_ok=True)
    (repository / ".git" / "info" / "attributes").write_text(_ATTRIBUTES)
    # Only one backup runs at a time, so this one is of a process that is gone.
    (repository / ".git" / "index.lock").unlink(missing_ok=True)


async def commit_all(repository: Path, message: str) -> str:
    """Commit the work tree as it is, also when nothing changed, and give the commit."""
    await _git(repository, "add", "--all", "--force", ".")
    await _git(repository, "commit", "--quiet", "--allow-empty", "--no-verify", "-m", message)
    code, commit = await asyncio.to_thread(read_git, repository, "rev-parse", "HEAD")
    if code != 0:
        raise RuntimeError("git rev-parse failed")
    return commit.strip()


def _find_problem(errors: str) -> PushProblem:
    said = errors.lower()
    for problem, signs in _PROBLEMS:
        if any(sign in said for sign in signs):
            return problem
    return "failed"


async def push(repository: Path, address: str, token: str | None) -> PushProblem | None:
    """Push the branch, never by force, and give what went wrong.

    The token is in the environment of git only, for this address, and no redirection takes
    the documents to another one.
    """
    environment = {**_ENVIRONMENT, "GIT_ALLOW_PROTOCOL": _PROTOCOLS}
    if token:
        environment |= _credential_env(token, address)
    code, errors = await _run_git(
        [
            "-c",
            "http.followRedirects=false",
            "push",
            "--quiet",
            address,
            f"{_BRANCH}:{_BRANCH}",
        ],
        cwd=repository,
        env=environment,
    )
    return None if code == 0 else _find_problem(errors)


async def clone_at(source: Path, repository: Path, commit: str) -> None:
    """Copy a repository, with the files of one commit in the work tree."""
    repository.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    await _git(repository.parent, "clone", "--quiet", "--no-checkout", str(source), str(repository))
    await _git(repository, "remote", "remove", "origin")
    await prepare_repository(repository)
    await _git(repository, "checkout", "--quiet", "--detach", commit)


async def return_to_branch(repository: Path) -> None:
    """After ``clone_at``: the next backup goes on where the newest one was."""
    await _git(repository, "checkout", "--quiet", _BRANCH)
