from fastapi import Request

from cognee.modules.notifications.texts import DEFAULT_LANGUAGE, LANGUAGES


def _weight(entry: str) -> float:
    for part in entry.split(";")[1:]:
        name, _, value = part.strip().partition("=")
        if name == "q":
            try:
                return float(value)
            except ValueError:
                return 0
    return 1


def find_request_language(request: Request) -> str | None:
    """The language the web UI is shown in, which it sends with every request.

    None when the request names none, as one that comes from a program.
    """
    accepted = [one for one in request.headers.get("accept-language", "").split(",") if one.strip()]
    for entry in sorted(accepted, key=_weight, reverse=True):
        language = entry.split(";")[0].strip().split("-")[0].lower()
        if language in LANGUAGES and _weight(entry) > 0:
            return language
    return DEFAULT_LANGUAGE if accepted else None


def get_request_language(request: Request) -> str:
    return find_request_language(request) or DEFAULT_LANGUAGE
