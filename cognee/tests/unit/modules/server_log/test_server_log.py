"""The log files of the server: read entry by entry, without contents, and deleted by age."""

import logging
import os
import time
from datetime import datetime, timedelta, timezone

import pytest

from cognee.modules.call_log.middleware import _problem
from cognee.modules.server_log import files
from cognee.modules.server_log.contents import CUT, take_out_contents
from cognee.modules.server_log.lines import _find
from cognee.shared.logging_utils import PlainFileHandler, current_call_id

CALL = "0b0f7a0e-2f8a-4f0e-9d57-0d9f6f1f2a11"
LONG = "what somebody wrote " * 8


@pytest.fixture
def handler(tmp_path, monkeypatch):
    monkeypatch.setattr(files, "resolve_logs_dir", lambda: tmp_path)
    made = PlainFileHandler(tmp_path / "server.log", encoding="utf-8")
    monkeypatch.setattr(files, "_handlers", lambda: [made])
    yield made
    made.close()


def _write(handler, level, message, exc_info=None):
    handler.emit(logging.LogRecord("some.part", level, "", 0, message, None, exc_info))


def _read(level="debug", text="", last=None, limit=100):
    now = datetime.now(timezone.utc)
    day = timedelta(days=1)
    return _find(now - 400 * day, now + day, level, text, last, limit)


def _put(path, *days_ago):
    now = datetime.now(timezone.utc)
    lines = [
        f"{now - timedelta(days=days):%Y-%m-%dT%H:%M:%S.%f} [INFO    ] {days} old [part]\n  more\n"
        for days in days_ago
    ]
    path.write_text("".join(lines))


def test_entries_are_read_the_newest_first(handler):
    _write(handler, logging.INFO, "first")
    token = current_call_id.set(CALL)
    _write(handler, logging.ERROR, "second\nwith a second line")
    current_call_id.reset(token)

    second, first = _read()["rows"]
    assert (first["text"], first["level"], first["source"]) == ("first", "info", "some.part")
    assert second["text"] == "second\nwith a second line"
    assert (second["level"], second["cut"]) == ("error", False)
    assert [row["text"] for row in _read(level="warning")["rows"]] == [second["text"]]
    assert _read(text=CALL)["rows"] == [second]
    assert _read(text=CALL.replace("-", ""))["rows"] == [second]
    assert _read(text="FIRST")["rows"] == [first]


def test_a_traceback_belongs_to_its_entry(handler):
    try:
        raise ValueError("broken")
    except ValueError as error:
        _write(handler, logging.ERROR, "it failed", (ValueError, error, error.__traceback__))
    [row] = _read()["rows"]
    assert row["text"].startswith("it failed")
    assert "ValueError: broken" in row["text"]
    assert row["source"] == "some.part"


@pytest.mark.parametrize("name", ["run_tasks_with_telemetry()", "run_tasks(tasks: [Task], data)"])
def test_a_logger_named_like_a_call(handler, name):
    token = current_call_id.set(CALL)
    handler._write_entry("INFO", "done", name)
    current_call_id.reset(token)
    [row] = _read(text=CALL)["rows"]
    assert (row["text"], row["source"]) == ("done", name)


def test_reading_on(handler):
    for number in range(5):
        _write(handler, logging.INFO, str(number))
    seen, last = [], None
    while True:
        page = _read(last=last, limit=2)
        seen += [row["text"] for row in page["rows"]]
        if not page["has_more"]:
            break
        at, times = page["rows"][-1]["id"].split("/")
        last = datetime.fromisoformat(at), int(times)
    assert seen == ["4", "3", "2", "1", "0"]


@pytest.mark.parametrize(
    "text",
    [
        f"IntegrityError\n[SQL: INSERT INTO data]\n[parameters: ('{LONG}', 1)]",
        f"IntegrityError\nDETAIL: Key (name)=({LONG}) already exists.",
        f"1 validation error\n  [type=int, input_value='{LONG}', input_type=str]",
        f"<failed_attempts><completion>{LONG}</completion></failed_attempts>",
        f"could not parse '{LONG}'",
        f'could not parse "{LONG}"',
    ],
)
def test_contents_are_taken_out(text):
    shown, cut = take_out_contents(text)
    assert cut
    assert CUT in shown
    assert "somebody" not in shown


def test_credentials_are_taken_out():
    shown, cut = take_out_contents("postgresql://me:hidden@db/x with Bearer abcdefghijkl")
    assert "hidden" not in shown
    assert "abcdefghijkl" not in shown
    assert not cut


def test_what_was_cut_is_not_found(handler):
    _write(handler, logging.INFO, f"could not parse '{LONG}'")
    assert _read(text="could not parse")["rows"][0]["cut"]
    assert _read(text="somebody")["rows"] == []


def test_deleting_by_age(handler, tmp_path):
    _put(tmp_path / "old.log", 9, 8)
    _put(tmp_path / "mixed.log", 9, 1)
    # The file in use is the newer one, also when the clock of the disk is a coarse one.
    earlier = time.time() - 60
    os.utime(tmp_path / "mixed.log", (earlier, earlier))
    _write(handler, logging.INFO, "now")
    before = datetime.now(timezone.utc) - timedelta(days=5)
    assert len(files.list_days_before(before)) == 2

    files.delete_entries_before(before)

    assert not (tmp_path / "old.log").exists()
    assert (tmp_path / "mixed.log").read_text().endswith(" 1 old [part]\n  more\n")
    assert "9 old" not in (tmp_path / "mixed.log").read_text()
    assert [row["text"] for row in _read()["rows"]] == ["now", "1 old\n  more"]


def test_the_file_in_use_goes_on(handler):
    _write(handler, logging.INFO, "gone")
    files.delete_entries_before(datetime.now(timezone.utc) + timedelta(seconds=1))
    assert _read()["rows"] == []
    _write(handler, logging.INFO, "new")
    assert [row["text"] for row in _read()["rows"]] == ["new"]


def test_writing_can_be_switched_off(handler):
    files.write_entries(False)
    _write(handler, logging.INFO, "unwritten")
    files.write_entries(True)
    _write(handler, logging.INFO, "written")
    assert [row["text"] for row in _read()["rows"]] == ["written"]


@pytest.mark.parametrize(
    ("status", "answered", "noted", "problem"),
    [
        (200, True, None, None),
        (200, True, "modelFailed", None),
        (200, False, None, "serverFailed"),
        (403, True, "modelFailed", "notAllowed"),
        (404, True, None, "notFound"),
        (409, True, None, "badRequest"),
        (409, True, "modelFailed", "modelFailed"),
        (429, True, None, "tooMuch"),
        (500, True, "tookTooLong", "tookTooLong"),
        (504, True, None, "tookTooLong"),
    ],
)
def test_why_a_call_failed(status, answered, noted, problem):
    assert _problem(status, answered, noted) == problem
