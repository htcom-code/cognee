"""Which days a question asks about, read from its words without a model call.

A day, a month, a stretch between two of them, and words such as "yesterday" or "지난주",
which count from today in the time zone of ``COGNEE_TIMEZONE``. Years ("2026", "last year")
are not read: they name too much to be what a question is about.
"""

import re
from calendar import monthrange
from datetime import date, datetime, timedelta
from typing import NamedTuple
from zoneinfo import ZoneInfo

from cognee.base_config import get_base_config

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# With a capital: "may 5" is usually the verb.
_MONTH_NAME = (
    r"(?P<name>Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?"
    r"|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?"
)
_YEAR = r"(?P<year>(?:19|20)\d{2})"
_MONTH = r"(?P<month>1[0-2]|0?[1-9])"
_DAY = r"(?P<day>3[01]|[12]\d|0?[1-9])"
_KOREAN_YEAR = r"(?<!\d)(?:(?P<year>(?:19|20)?\d{2})년\s*)?(?<!\d)"
_DAYS = tuple(
    re.compile(pattern)
    for pattern in (
        # 2026-08-27, 2026_08_27, 2026/8/27, 2026. 8. 27.
        rf"(?<!\d){_YEAR}(?P<between>[-_/]|\.\s?){_MONTH}(?P=between){_DAY}(?!\d)",
        # 20260827
        rf"(?<!\d){_YEAR}(?P<month>1[0-2]|0[1-9])(?P<day>3[01]|[12]\d|0[1-9])(?!\d)",
        # 2026년 8월 27일, 26년 8월 27일, 8월 27일; "27일간" is a length of time
        rf"{_KOREAN_YEAR}{_MONTH}월\s*{_DAY}일(?!간)",
        # August 27, 2026 and August 27
        rf"\b{_MONTH_NAME}\s+{_DAY}(?:st|nd|rd|th)?(?![\d\w])(?:,?\s+{_YEAR}(?!\d))?",
        # 27 August 2026 and 27 August
        rf"(?<!\d){_DAY}(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH_NAME}(?!\w)(?:,?\s+{_YEAR}(?!\d))?",
    )
)
_WHOLE_MONTHS = tuple(
    re.compile(pattern)
    for pattern in (
        # 2026-08
        rf"(?<![\d-]){_YEAR}-(?P<month>1[0-2]|0[1-9])(?![-\d])",
        # 2026년 8월, 8월; not "8월 4주차", whose weeks everybody counts in another way
        rf"{_KOREAN_YEAR}{_MONTH}월(?!\s*\d+\s*(?:일|주))",
        # August 2026, in August
        rf"\b{_MONTH_NAME}\s+{_YEAR}(?!\d)",
        rf"\b(?:[Ii]n|[Dd]uring|[Ff]rom|[Tt]o|[Uu]ntil|[Tt]hrough)\s+{_MONTH_NAME}(?!\w|\s+\d)",
    )
)
# Between the two ends of a stretch: 8월 3일부터 7일까지, 2026-08-03 ~ 2026-08-07, August 3 to 7.
_UNTIL = r"\s*(?:부터|에서|~|–|—|\s-\s|\bto\b|\bthrough\b|\buntil\b)\s*"
_JOINS = re.compile(_UNTIL)
_JOINS_BETWEEN = re.compile(r"\s+and\s+")
_SAME_MONTH_END = re.compile(
    rf"{_UNTIL}(?:{_DAY}일(?!간)|(?P<english>3[01]|[12]\d|0?[1-9])(?:st|nd|rd|th)?(?![\w:.-]))"
)

# 7~8월, 8월 3~7일 and 8월 27일과 28일, written out so that both ends are read alike.
_SHORTENED = (
    (re.compile(r"(?<![\d-])(\d{1,2})\s*[~–-]\s*(?=\d{1,2}월)"), r"\1월~"),
    (re.compile(r"(월\s*\d{1,2})\s*[~–-]\s*(?=\d{1,2}일)"), r"\1일~"),
    (re.compile(r"((\d{1,2}월)\s*\d{1,2}일\s*(?:과|와|및|,)\s*)(?=\d{1,2}일(?!간))"), r"\1\2 "),
)

_DAYS_BACK = {"오늘": 0, "어제": 1, "그제": 2, "그저께": 2, "today": 0, "yesterday": 1}
_WEEKS_BACK = {
    **dict.fromkeys(("이번주", "금주", "this week"), 0),
    **dict.fromkeys(("지난주", "저번주", "last week"), 1),
    "지지난주": 2,
}
_MONTHS_BACK = {
    **dict.fromkeys(("이번달", "이달", "this month"), 0),
    **dict.fromkeys(("지난달", "저번달", "last month"), 1),
    "지지난달": 2,
}
_WEEKDAYS = "월화수목금토일"
_RELATIVE = re.compile(
    r"(?<![가-힣])(?:"
    r"(?P<week>(?:이번|지지난|지난|저번)\s?주(?=[^가-힣]|$|[에엔의는은도와과랑이가]|부터|까지|동안)"
    rf"|금주)(?:\s*(?P<weekday>[{_WEEKDAYS}])요일)?"
    r"|(?P<weekend>(?:이번|지지난|지난|저번)\s?주)말"
    r"|(?P<month>(?:이번|지지난|지난|저번)\s?달|이달)"
    r"|(?:최근|지난)\s*(?P<last>\d{1,3})\s*일"
    r"|(?P<ago>\d{1,3})\s*일\s*전"
    r"|(?P<day>오늘|어제|그제|그저께)"
    r")"
    r"|\b(?:(?P<week_en>this week|last week)|(?P<month_en>this month|last month)"
    r"|(?:last|past)\s+(?P<last_en>\d{1,3})\s+days|(?P<ago_en>\d{1,3})\s+days?\s+ago"
    r"|(?P<day_en>today|yesterday))\b",
    re.IGNORECASE,
)


class NamedDay(NamedTuple):
    """A day as it was written; ``year`` is None when none was."""

    year: int | None
    month: int
    day: int


class Period(NamedTuple):
    """The days from ``first`` to ``last``, both included.

    ``said`` is the word that stood for them when it counts from today, such as "지난주".
    """

    first: NamedDay
    last: NamedDay
    said: str | None = None

    def covers(self, day: NamedDay) -> bool:
        """Whether ``day`` is one of them, where a year that was not written fits every year."""
        if None not in (self.first.year, self.last.year, day.year):
            return self.first <= day <= self.last
        first, last = self.first[1:], self.last[1:]
        if first <= last:
            return first <= day[1:] <= last
        # Over the turn of a year.
        return day[1:] >= first or day[1:] <= last


class _Found(NamedTuple):
    start: int
    end: int
    period: Period


def _named_day(day: date) -> NamedDay:
    return NamedDay(day.year, day.month, day.day)


def _year_and_month(match: re.Match) -> tuple[int | None, int]:
    found = match.groupdict()
    year = int(found["year"]) if found.get("year") else None
    if year is not None and year < 100:
        year += 2000
    month = _MONTHS.index(found["name"][:3]) + 1 if "name" in found else found["month"]
    return year, int(month)


def _find_days(text: str) -> list[_Found]:
    found = []
    for pattern in _DAYS:
        for match in pattern.finditer(text):
            day = NamedDay(*_year_and_month(match), int(match["day"]))
            found.append(_Found(*match.span(), Period(day, day)))
    return found


def read_days(text: str) -> set[NamedDay]:
    """Every day that is written out in ``text``."""
    return {found.period.first for found in _find_days(text)}


def _find_months(text: str) -> list[_Found]:
    found = []
    for pattern in _WHOLE_MONTHS:
        for match in pattern.finditer(text):
            year, month = _year_and_month(match)
            # 2024: a leap year, so that a month without a year has all of its days.
            last = monthrange(year or 2024, month)[1]
            start = match.start("name") if "name" in match.groupdict() else match.start()
            period = Period(NamedDay(year, month, 1), NamedDay(year, month, last))
            found.append(_Found(start, match.end(), period))
    return found


def _find_relative(text: str, today: date) -> list[_Found]:
    found = []
    for match in _RELATIVE.finditer(text):
        parts = {name: value for name, value in match.groupdict().items() if value}
        if week := parts.get("week") or parts.get("week_en") or parts.get("weekend"):
            monday = today - timedelta(days=today.weekday() + 7 * _WEEKS_BACK[_plain(week)])
            first, last = monday, monday + timedelta(days=6)
            if "weekday" in parts:
                first = last = monday + timedelta(days=_WEEKDAYS.index(parts["weekday"]))
            elif "weekend" in parts:
                first = monday + timedelta(days=5)
        elif month := parts.get("month") or parts.get("month_en"):
            first = today.replace(day=1)
            for _ in range(_MONTHS_BACK[_plain(month)]):
                first = (first - timedelta(days=1)).replace(day=1)
            last = first.replace(day=monthrange(first.year, first.month)[1])
        elif days := parts.get("last") or parts.get("last_en"):
            first, last = today - timedelta(days=int(days)), today
        elif days := parts.get("ago") or parts.get("ago_en"):
            first = last = today - timedelta(days=int(days))
        else:
            day = parts.get("day") or parts["day_en"]
            first = last = today - timedelta(days=_DAYS_BACK[day.lower()])
        period = Period(_named_day(first), _named_day(last), match[0])
        found.append(_Found(*match.span(), period))
    return found


def _plain(word: str) -> str:
    """The word as the tables above have it: Korean without spaces, English in small letters."""
    word = word.lower()
    return word if word.isascii() else word.replace(" ", "")


def _stretch(first: Period, last: Period) -> Period:
    """From the start of ``first`` to the end of ``last``, which share a year written once."""
    start, end = first.first, last.last
    if end.year is None and start.year is not None:
        end = end._replace(year=start.year + (end[1:] < start[1:]))
    elif start.year is None and end.year is not None:
        start = start._replace(year=end.year - (end[1:] < start[1:]))
    said = " – ".join(word for word in (first.said, last.said) if word)
    return Period(start, end, said or None)


def _join_stretches(text: str, found: list[_Found]) -> list[Period]:
    """Two periods with "부터", "~" or "to" between them are the two ends of one."""
    periods: list[Period] = []
    at = 0
    while at < len(found):
        start, end, period = found[at]
        following = found[at + 1] if at + 1 < len(found) else None
        between = text[end : following.start] if following else ""
        if following and (
            _JOINS.fullmatch(between)
            or (
                _JOINS_BETWEEN.fullmatch(between)
                and re.search(r"\bbetween\s+$", text[:start], re.IGNORECASE)
            )
        ):
            periods.append(_stretch(period, following.period))
            at += 2
            continue
        same_month = _SAME_MONTH_END.match(text, end) if period.first == period.last else None
        if same_month and not period.said:
            last = int(same_month["day"] or same_month["english"])
            if last > period.first.day:
                period = Period(period.first, period.first._replace(day=last))
        periods.append(period)
        at += 1
    return periods


def today_here() -> date:
    """Today in the time zone that the people who use this server live in."""
    return datetime.now(ZoneInfo(get_base_config().timezone)).date()


def _find(text: str, today: date) -> list[_Found]:
    found = [*_find_days(text), *_find_months(text), *_find_relative(text, today)]
    found.sort(key=lambda one: (one.start, -one.end))
    apart: list[_Found] = []
    for one in found:
        if not apart or one.start >= apart[-1].end:
            apart.append(one)
    return apart


def read_periods(text: str, today: date | None = None) -> list[Period]:
    """Every stretch of days that ``text`` names, in the order it names them."""
    for short, written_out in _SHORTENED:
        text = short.sub(written_out, text)
    return _join_stretches(text, _find(text, today or today_here()))


def without_periods(text: str) -> str:
    """``text`` without its days and months, which pull a search to passages full of dates."""
    for one in reversed(_find(text, today_here())):
        text = text[: one.start] + text[one.end :]
    return text.strip()


def describe_relative_periods(text: str) -> str:
    """Tell the model which days words such as "last week" in ``text`` mean, or ""."""
    today = today_here()
    lines = [
        f'"{period.said}" is {_written(period.first)}'
        + ("" if period.first == period.last else f" to {_written(period.last)}")
        for period in read_periods(text, today)
        if period.said
    ]
    return "\n".join([f"Today is {today.isoformat()}.", *lines]) if lines else ""


def _written(day: NamedDay) -> str:
    return "-".join(([str(day.year)] if day.year else []) + [f"{day.month:02d}", f"{day.day:02d}"])
