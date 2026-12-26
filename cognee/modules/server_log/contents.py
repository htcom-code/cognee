"""Take what people stored or asked out of a log entry before anybody sees it.

Our own messages do not hold it. Errors of libraries do: they quote the value that did not fit.
"""

import re

from cognee.modules.operations.scrub_error import SECRET_PATTERNS

CUT = "[…]"

_CONTENTS = (
    # SQLAlchemy: the values of a statement.
    (re.compile(r"\[parameters: .*?(?=\n\(Background on|\n\d{4}-|\Z)", re.DOTALL), CUT),
    # PostgreSQL: the row that did not fit.
    (re.compile(r"(DETAIL: ).*"), rf"\1{CUT}"),
    # pydantic: the value that is not valid.
    (re.compile(r"input_value=.*?(?=, input_type=)", re.DOTALL), f"input_value={CUT}"),
    # instructor: what the model answered, once for each try.
    (re.compile(r"<(completion|generation)>.*?</\1>", re.DOTALL), CUT),
    (re.compile(r"\b(ModelResponse|ChatCompletion)\(.*", re.DOTALL), CUT),
    # Any other long quotation.
    (re.compile(r"'(?:[^'\\\n]|\\.){80,}'"), f"'{CUT}'"),
    (re.compile(r'"(?:[^"\\\n]|\\.){80,}"'), f'"{CUT}"'),
)


def take_out_contents(text: str) -> tuple[str, bool]:
    """The entry without contents and credentials, and whether contents were in it."""
    cut = 0
    for pattern, replacement in _CONTENTS:
        text, times = pattern.subn(replacement, text)
        cut += times
    for pattern, replacement in SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    return text, cut > 0
