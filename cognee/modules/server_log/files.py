"""The files ``cognee/shared/logging_utils.py`` writes, entry by entry. Blocking: use a thread."""

import logging
import os
import re
from collections.abc import Iterator
from datetime import date, datetime, timezone
from pathlib import Path
from typing import NamedTuple

from cognee.shared.logging_utils import PlainFileHandler, resolve_logs_dir

_HEAD = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?) \[([A-Z]+) *\] ")
# Some loggers are named like a call, such as "run_tasks(tasks: [Task], data)".
_TAIL = re.compile(r"(?: call=([0-9a-f-]{36}))? \[([\w.\-]+(?:\(.*\))?)\]$", re.MULTILINE)


class Entry(NamedTuple):
    # When it was written, and which one of that moment.
    key: tuple[datetime, int]
    level: str
    call_id: str | None
    source: str
    text: str


def _handlers() -> list[PlainFileHandler]:
    return [one for one in logging.getLogger().handlers if isinstance(one, PlainFileHandler)]


def _read_head(line: str) -> tuple[datetime, str] | None:
    head = _HEAD.match(line)
    if head is None:
        return None
    return datetime.fromisoformat(head[1]).replace(tzinfo=timezone.utc), head[2]


def _list_files() -> list[Path]:
    """The newest first."""
    folder = resolve_logs_dir()
    files = [] if folder is None else [one for one in folder.glob("*.log*") if one.is_file()]
    return sorted(files, key=lambda one: one.stat().st_mtime, reverse=True)


def _to_entry(key: tuple[datetime, int], level: str, text: str) -> Entry:
    tail = _TAIL.search(text)
    if tail is None:
        return Entry(key, level, None, "", text.rstrip())
    # A traceback stands below the line that names the logger.
    rest = text[: tail.start()] + text[tail.end() :]
    return Entry(key, level, tail[1], tail[2], rest.rstrip())


def _read_file(path: Path, since: datetime, until: datetime) -> Iterator[Entry]:
    key, level, lines = None, "", []
    times = 0
    with open(path, encoding="utf-8", errors="replace") as file:
        for line in file:
            head = _read_head(line)
            if head is None:
                if key is not None:
                    lines.append(line)
                continue
            if key is not None:
                if since <= key[0] < until:
                    yield _to_entry(key, level, "".join(lines))
                times = times + 1 if head[0] == key[0] else 0
            if head[0] >= until:
                return
            key, level = (head[0], times), head[1]
            lines = [_HEAD.sub("", line, count=1)]
    if key is not None and since <= key[0] < until:
        yield _to_entry(key, level, "".join(lines))


def read_entries(since: datetime, until: datetime) -> Iterator[Entry]:
    """The entries of that time, the newest first."""
    for path in _list_files():
        if datetime.fromtimestamp(path.stat().st_mtime, timezone.utc) >= since:
            yield from reversed(list(_read_file(path, since, until)))


def list_days_before(moment: datetime) -> set[date]:
    """The days that have entries from before."""
    days = set()
    for path in _list_files():
        with open(path, encoding="utf-8", errors="replace") as file:
            for line in file:
                head = _read_head(line)
                if head is not None and head[0] < moment:
                    days.add(head[0].date())
    return days


def _delete_from_file(path: Path, moment: datetime, in_use: bool) -> None:
    with open(path, "r+b") as file:
        offset = 0
        for line in file:
            head = _read_head(line[:64].decode("utf-8", errors="replace"))
            if head is not None and head[0] >= moment:
                break
            offset += len(line)
        else:
            if not in_use:
                path.unlink()
                return
        if offset == 0:
            return
        times = path.stat()
        file.seek(offset)
        rest = file.read()
        file.seek(0)
        file.write(rest)
        file.truncate()
    # The files are told apart by the time they were last written to.
    os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))


def delete_entries_before(moment: datetime) -> None:
    """The file in use is cut in place: a handler appends to it, wherever it ends."""
    handlers = _handlers()
    in_use = {Path(one.baseFilename) for one in handlers}
    for one in handlers:
        one.acquire()
    try:
        for path in _list_files():
            _delete_from_file(path, moment, path.resolve() in {one.resolve() for one in in_use})
    finally:
        for one in handlers:
            one.release()


def write_entries(on: bool) -> None:
    """Whether this process writes to its file at all."""
    for one in _handlers():
        one.paused = not on
