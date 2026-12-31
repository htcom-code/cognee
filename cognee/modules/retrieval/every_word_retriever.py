"""The chunks in which every word of the query stands."""

import asyncio
import re
import unicodedata
from typing import Any

from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.modules.retrieval.bm25_retriever import BM25ChunksRetriever
from cognee.modules.retrieval.lexical_retriever import CJK
from cognee.modules.retrieval.utils.conflict_context import attach_chunk_conflicts

_QUOTED = re.compile(r'["“”„]([^"“”„]*)["“”„]')
_WORD = re.compile(r"\w+")
_LETTER = rf"[^\W{CJK}]"


def _fold(text: str) -> str:
    """Without capitals, and with one space where a text has a line break or several."""
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def _to_pattern(words: str) -> re.Pattern[str]:
    """These words, and not a part of a longer one: "port" does not stand in "report".

    Korean, Japanese and Chinese are written on without a space, so there a word may go on.
    """
    begins = rf"(?<!{_LETTER})" if re.match(_LETTER, words[0]) else ""
    ends = rf"(?!{_LETTER})" if re.match(_LETTER, words[-1]) else ""
    return re.compile(f"{begins}{re.escape(words)}{ends}")


def read_words(query: str) -> list[re.Pattern[str]]:
    """What a text must have, all of it: each word, and each part in quotes as it is written."""
    quoted = [_fold(part) for part in _QUOTED.findall(query)]
    words = _WORD.findall(_fold(_QUOTED.sub(" ", query)))
    return [_to_pattern(one) for one in dict.fromkeys([*quoted, *words]) if one]


class EveryWordRetriever(BM25ChunksRetriever):
    """Every chunk that has all words of the query, and what is in quotes exactly so.

    Capitals do not count. BM25 only puts them in order: by itself it also finds a chunk with
    one of the words, or with two letters of a Korean one. There is no ``top_k``, so that no
    match is lost.
    """

    def __init__(self):
        super().__init__(stop_words=[])

    def _find(self, query: str, nodes: list[Any]) -> list[dict[str, Any]]:
        wanted = read_words(query)
        if not wanted:
            return []
        found = {}
        for node_id, chunk in nodes:
            text = _fold(chunk.get("text") or "")
            if all(words.search(text) for words in wanted):
                found[str(node_id)] = {**chunk, "id": str(node_id)}
        self.chunks = {id_: self.tokenizer(chunk["text"]) for id_, chunk in found.items()}
        self._build_corpus_stats()
        tokens = self.tokenizer(query)
        scores = {id_: self.scorer(tokens, chunk) for id_, chunk in self.chunks.items()}
        return [found[id_] for id_ in sorted(found, key=lambda id_: (-scores[id_], id_))]

    async def get_retrieved_objects(self, query: str) -> list[dict[str, Any]]:
        nodes, _ = await (await get_graph_engine()).get_filtered_graph_data(
            [{"type": ["DocumentChunk"]}], include_edges=False
        )
        found = await asyncio.to_thread(self._find, query, nodes)
        await attach_chunk_conflicts(found)
        return found
