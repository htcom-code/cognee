"""The words of the messages. Written with the screens, in ``cognee-frontend/design``.

``messages/*.json`` is a copy of what is needed here; a test compares the two.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .events import DECIDED
from .models import Notice

DEFAULT_LANGUAGE = "en"
_MESSAGES: dict[str, dict[str, Any]] = {
    path.stem: json.loads(path.read_text(encoding="utf-8"))
    for path in sorted((Path(__file__).parent / "messages").glob("*.json"))
}
LANGUAGES = frozenset(_MESSAGES)

_PLACE = re.compile(r"\{(\w+)\}")
_BETWEEN_SENTENCES = re.compile(r"(?<=\.)\s+")

_DATASET_LEVELS = {"read": "view", "write": "edit", "delete": "editAndDelete"}
_PATHS = {
    "signUp": "/settings/accounts",
    "joinRequest": "/team/requests",
    "levelRequest": "/team/requests",
    "datasetRequest": "/team/requests",
    "connectionRequest": "/connections/everybody",
    "sourceRequest": "/sources",
    "addedToTeam": "/team",
    "datasetShared": "/datasets",
    "newConnection": "/connections",
}


@dataclass(frozen=True)
class Message:
    title: str
    text: str
    button: str
    # Below the address of the web UI.
    path: str
    # Why this person gets it.
    why: str
    subject: str | None = None
    # How long the link works.
    until: str = ""


def say(language: str, key: str, **values: str | None) -> str:
    """The text ``key`` with the values in it. A sentence whose value is missing is left out."""
    text: Any = _MESSAGES[language]
    for part in key.split("."):
        text = text[part]
    sentences = [
        sentence
        for sentence in _BETWEEN_SENTENCES.split(text)
        if all(values.get(name) for name in _PLACE.findall(sentence))
    ]
    return " ".join(
        _PLACE.sub(lambda place: str(values[place[1]]), sentence) for sentence in sentences
    )


def _values(notice: Notice, language: str) -> dict[str, str | None]:
    details = notice.details
    access = details["access"]
    level = None
    if access:
        of_dataset = notice.event == "datasetShared" or details["answer"] == "dataset"
        key = f"share.{_DATASET_LEVELS[access]}" if of_dataset else f"team.{access}"
        level = say(language, f"levels.{key}")
    names = ("person", "actor", "team", "message", "reason", "about", "dataset", "tool")
    return {**{name: details.get(name) for name in names}, "level": level}


def write_message(notice: Notice, language: str) -> Message:
    event, values = notice.event, _values(notice, language)
    key = f"mails.notify.{event}"
    path = _PATHS.get(event, "/")
    if event == "requestAnswered":
        answer = notice.details["answer"]
        values["answer"] = say(language, f"mails.answers.{answer}", **values)
        if answer.startswith("connection"):
            path = "/connections"
        elif answer.startswith("source"):
            path = "/sources"
    text = say(language, f"{key}.text", **values)
    if event == "accountApproved":
        # One sentence for each team they came into.
        places = notice.details.get("places") or [{"team": None, "access": None}]
        said = [
            say(
                language,
                f"{key}.text",
                team=place["team"],
                level=place["access"] and say(language, f"levels.team.{place['access']}"),
            )
            for place in places
        ]
        first = say(language, f"{key}.text")
        text = " ".join([first, *(one.removeprefix(first).strip() for one in said)]).strip()
    return Message(
        title=say(language, f"{key}.title", **values),
        text=text,
        button=say(language, f"{key}.button"),
        path=path,
        why=say(language, "mails.whyDecide" if event in DECIDED else "mails.whyYou"),
    )
