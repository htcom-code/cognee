"""Which days a question asks about."""

from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from cognee.modules.retrieval.hybrid import asked_periods
from cognee.modules.retrieval.hybrid.asked_periods import (
    NamedDay,
    Period,
    describe_relative_periods,
    read_days,
    read_periods,
    without_periods,
)

# A Sunday, the last day of its week.
TODAY = date(2027, 1, 3)


@pytest.mark.parametrize(
    ("text", "days"),
    [
        ("2026-08-27", {(2026, 8, 27)}),
        ("notes_2026_08_27_final", {(2026, 8, 27)}),
        ("2026/8/7 회의", {(2026, 8, 7)}),
        ("2026. 8. 27.에 한 일", {(2026, 8, 27)}),
        ("minutes-20260827", {(2026, 8, 27)}),
        ("2026년 8월 27일에는 무슨 작업을 했나?", {(2026, 8, 27)}),
        ("26년 8월 27일", {(2026, 8, 27)}),
        ("8월 7일 작업 내용을 정리해줘", {(None, 8, 7)}),
        ("8월 7일과 12월 14일", {(None, 8, 7), (None, 12, 14)}),
        ("What was done on August 27, 2026?", {(2026, 8, 27)}),
        ("the 27th of Aug 2026", {(2026, 8, 27)}),
        ("on March 3rd", {(None, 3, 3)}),
        ("2026년 8월에 한 일", set()),
        ("August 2026", set()),
        ("3월 5일간 진행한 교육", set()),
        ("you may 5 times retry", set()),
        ("ticket 120260827", set()),
        ("version 2026-13-40", set()),
        ("ACT-544를 병합한 커밋", set()),
    ],
)
def test_reads_the_days_that_are_written_out(text, days):
    assert read_days(text) == {NamedDay(*day) for day in days}


@pytest.mark.parametrize(
    ("text", "first", "last"),
    [
        ("8월 7일 작업", (None, 8, 7), (None, 8, 7)),
        ("2026년 8월에 한 일", (2026, 8, 1), (2026, 8, 31)),
        ("8월에 한 일", (None, 8, 1), (None, 8, 31)),
        ("2026-02 보고", (2026, 2, 1), (2026, 2, 28)),
        ("What happened in August?", (None, 8, 1), (None, 8, 31)),
        ("the August 2026 report", (2026, 8, 1), (2026, 8, 31)),
        ("8월 3일부터 7일까지", (None, 8, 3), (None, 8, 7)),
        ("8월 3~7일", (None, 8, 3), (None, 8, 7)),
        ("2026년 8월 3일부터 9월 2일까지", (2026, 8, 3), (2026, 9, 2)),
        ("2026년 12월 28일부터 1월 3일까지", (2026, 12, 28), (2027, 1, 3)),
        ("2026-08-03 ~ 2026-08-07", (2026, 8, 3), (2026, 8, 7)),
        ("7~8월에 한 일", (None, 7, 1), (None, 8, 31)),
        ("from July to August 2026", (2026, 7, 1), (2026, 8, 31)),
        ("August 3 to 7", (None, 8, 3), (None, 8, 7)),
        ("between August 3 and August 7, 2026", (2026, 8, 3), (2026, 8, 7)),
        ("오늘 한 일", (2027, 1, 3), (2027, 1, 3)),
        ("어제 뭐 했지?", (2027, 1, 2), (2027, 1, 2)),
        ("3일 전에 한 일", (2026, 12, 31), (2026, 12, 31)),
        ("이번 주에 한 일", (2026, 12, 28), (2027, 1, 3)),
        ("지난주에 한 일", (2026, 12, 21), (2026, 12, 27)),
        ("지난주 금요일에는?", (2026, 12, 25), (2026, 12, 25)),
        ("지난주말 배포", (2026, 12, 26), (2026, 12, 27)),
        ("what did we do last week", (2026, 12, 21), (2026, 12, 27)),
        ("지난달에 한 일", (2026, 12, 1), (2026, 12, 31)),
        ("지지난달", (2026, 11, 1), (2026, 11, 30)),
        ("최근 7일 작업", (2026, 12, 27), (2027, 1, 3)),
        ("지난주부터 어제까지", (2026, 12, 21), (2027, 1, 2)),
    ],
)
def test_reads_stretches_of_days(text, first, last):
    (period,) = read_periods(text, TODAY)

    assert (period.first, period.last) == (first, last)


@pytest.mark.parametrize(
    "text",
    [
        "11월 4주차 주간회의의 1번 안건은?",
        "3개월 전부터",
        "전주 지사 연락처",
        "May I ask who merged it?",
        "3월 5일간 진행한 교육",
        "작년 매출",
        "전표가 안 보인 원인은?",
    ],
)
def test_reads_nothing_else_as_a_time(text):
    assert read_periods(text, TODAY) == []


def test_reads_two_days_of_one_month():
    days = [period.first for period in read_periods("8월 27일과 28일에 한 일", TODAY)]

    assert days == [(None, 8, 27), (None, 8, 28)]


def test_a_year_that_was_not_written_fits_every_year():
    august = Period(NamedDay(None, 8, 1), NamedDay(None, 8, 31))
    turn = Period(NamedDay(None, 12, 28), NamedDay(None, 1, 3))
    week = Period(NamedDay(2026, 12, 28), NamedDay(2027, 1, 3))

    assert august.covers(NamedDay(2025, 8, 27)) and august.covers(NamedDay(2026, 8, 1))
    assert not august.covers(NamedDay(2026, 9, 1))
    assert turn.covers(NamedDay(2027, 1, 1)) and not turn.covers(NamedDay(2027, 1, 4))
    assert week.covers(NamedDay(2027, 1, 1)) and not week.covers(NamedDay(2026, 1, 1))
    assert week.covers(NamedDay(None, 1, 1))


def test_tells_which_days_a_relative_word_means():
    with patch.object(asked_periods, "today_here", return_value=TODAY):
        assert describe_relative_periods("지난주와 어제") == (
            'Today is 2027-01-03.\n"지난주" is 2026-12-21 to 2026-12-27\n"어제" is 2027-01-02'
        )
        assert describe_relative_periods("2026-08-27") == ""


def test_today_is_that_of_the_time_zone_of_the_server():
    def day(zone):
        config = SimpleNamespace(timezone=zone)
        with patch.object(asked_periods, "get_base_config", return_value=config):
            return asked_periods.today_here()

    # 26 hours apart: never the same day.
    assert day("Pacific/Kiritimati") > day("Etc/GMT+12")


def test_a_search_within_a_period_leaves_the_period_out():
    assert without_periods("7월에 삭제 방식은?") == "에 삭제 방식은?"
    assert without_periods("2026-08-27") == ""
