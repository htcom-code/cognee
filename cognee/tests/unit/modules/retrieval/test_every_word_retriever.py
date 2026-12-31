"""Finding by words: every word of the question stands in the text, a part in quotes exactly so."""

import pytest

from cognee.modules.retrieval.every_word_retriever import EveryWordRetriever


@pytest.mark.parametrize(
    ("question", "text", "found"),
    [
        ("harbor PLAN", "The plan of the Harbor.", True),
        ("harbor plan", "The plan of the valley.", False),
        ("port", "A report.", False),
        ("port", "Is it a port?", True),
        # Words that a ranking leaves out count as well.
        ("the plan", "Plan of 2026", False),
        ('"plan of the harbor"', "The plan\n of  the Harbor.", True),
        ('"plan of the harbor"', "The harbor plan of the year.", False),
        ('"plan" harbor', "Planning a harbor.", False),
        ("\u201cold plan\u201d", "An OLD plan", True),
        # A quote that was not closed is none.
        ('"old plan', "The plan is old.", True),
        ("v1.2", "Version v1.2 is out.", True),
        # Korean: with a particle, and not by a pair of letters.
        ("항구 계획", "새 항구의 계획을 세웠다.", True),
        ("항구도시", "항구가 있는 도시", False),
        ("배", "배가 온다", True),
        ("Harbor는", "Harbor는 크다", True),
        ("Harbor", "Harbor는 크다", True),
        # Composed and decomposed letters are the same.
        ("caf\u00e9", "The cafe\u0301.", True),
        ("...", "...", False),
        ('""', "Nothing", False),
    ],
)
def test_what_is_found(question, text, found):
    nodes = [("a", {"text": text}), ("b", {"text": None})]
    assert [one["id"] for one in EveryWordRetriever()._find(question, nodes)] == ["a"] * found


def test_the_best_is_first_and_none_is_cut():
    nodes = [(str(at), {"text": "plan " + "word " * at}) for at in range(200)]
    found = EveryWordRetriever()._find("plan", nodes)
    assert [one["id"] for one in found] == [str(at) for at in range(200)]
