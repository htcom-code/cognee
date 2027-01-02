"""The uncut result of a hybrid fetch, and the one step that cuts it.

A hybrid fetch produces more than it shows: ranked chunks, ranked entities with
their edge bullets, and the ranked fact candidates read from their neighbourhoods. ``HybridCandidates`` carries that as
a value, so a retriever can reorder the lists before showing them (the temporal
rerank) without the fetch having decided anything. ``leading_chunk_ids`` names the chunks
of the documents the question asked for by their day (``named_days``): they stay in front
whatever reorders the rest.

``finalize`` is the only place a candidate list is cut. It cuts chunks and
entities to the limits it is given and selects the standalone facts against
the entities it keeps, so a fact is dropped as "already shown under entity X"
only when X is shown.
"""

from dataclasses import dataclass, field, replace

from cognee.modules.retrieval.hybrid.facts import FactCandidates, select_facts_from_candidates
from cognee.modules.retrieval.utils.conflict_context import PASSAGE_HEADER_KEY
from cognee.modules.retrieval.utils.results import payload, result_id


@dataclass(frozen=True)
class HybridCandidates:
    """Everything one hybrid fetch found, in rank order, before any cut."""

    chunks: list = field(default_factory=list)
    chunk_summaries: dict = field(default_factory=dict)
    entities: list = field(default_factory=list)
    fact_candidates: FactCandidates = field(default_factory=FactCandidates)
    leading_chunk_ids: frozenset[str] = frozenset()

    def prioritize(
        self,
        chunk_ids: set[str],
        entity_ids: set[str],
        chunk_rank: dict[str, float] | None = None,
    ) -> "HybridCandidates":
        """The same candidates with the named chunks and entities moved to the front.

        A stable partition: nothing is removed or altered, and the fetch order is
        kept among the unnamed. Among the named chunks ``chunk_rank`` (lower
        first; a chunk without a rank goes last) orders them, else the fetch
        order stays.
        """
        chunks = self._first(self.chunks, chunk_ids)
        if chunk_rank:
            named = [chunk for chunk in chunks if result_id(chunk) in chunk_ids]
            named.sort(key=lambda chunk: chunk_rank.get(result_id(chunk), float("inf")))
            chunks = named + chunks[len(named) :]
        return replace(self, chunks=chunks, entities=self._first(self.entities, entity_ids))

    def extend(self, chunks: list) -> "HybridCandidates":
        """The same candidates with new chunks appended.

        A chunk whose id is already a candidate is not added again; order is
        kept, so the fetch's ranking stays ahead of what is appended.
        """
        known = {result_id(chunk) for chunk in self.chunks}
        return replace(
            self,
            chunks=list(self.chunks) + [chunk for chunk in chunks if result_id(chunk) not in known],
        )

    def lead_with(self, chunks: list) -> "HybridCandidates":
        """The same candidates with ``chunks`` added and kept before all others.

        They replace candidates with the same id and keep the order they are given in.
        """
        ids = frozenset(chunk_id for chunk_id in map(result_id, chunks) if chunk_id)
        rest = [chunk for chunk in self.chunks if result_id(chunk) not in ids]
        return replace(self, chunks=[*chunks, *rest], leading_chunk_ids=ids)

    def finalize(self, *, chunks_limit: int, entities_limit: int) -> dict:
        """Cut to the limits and select facts against the entities kept."""
        chunks = self._first(self.chunks, self.leading_chunk_ids)[:chunks_limit]
        if self.leading_chunk_ids:
            self._name_documents(chunks)
        entities = list(self.entities)[:entities_limit]
        return {
            "chunks": chunks,
            "chunk_summaries": self._summaries_for(self.chunk_summaries, chunks),
            "entities": entities,
            "facts": select_facts_from_candidates(self.fact_candidates, entities),
        }

    @staticmethod
    def _name_documents(chunks: list) -> None:
        """Name its document above every passage that has no header yet.

        Next to the document of the day that was asked for, a passage without a name reads as
        if it were about that day too.
        """
        for chunk in chunks:
            chunk_payload = payload(chunk)
            name = chunk_payload.get("document_name")
            if name and not chunk_payload.get(PASSAGE_HEADER_KEY):
                chunk_payload[PASSAGE_HEADER_KEY] = name

    @staticmethod
    def _first(items: list, ids: set[str]) -> list:
        first = [item for item in items if result_id(item) in ids]
        rest = [item for item in items if result_id(item) not in ids]
        return first + rest

    @staticmethod
    def _summaries_for(summaries: dict, chunks: list) -> dict:
        chunk_ids = {result_id(chunk) for chunk in chunks}
        return {key: value for key, value in (summaries or {}).items() if str(key) in chunk_ids}
