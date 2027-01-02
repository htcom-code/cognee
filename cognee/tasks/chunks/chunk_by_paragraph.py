from collections.abc import Iterator
from itertools import starmap
from typing import Any, NamedTuple
from uuid import NAMESPACE_OID, UUID, uuid5

from .chunk_by_sentence import chunk_by_sentence


def chunk_by_paragraph(
    data: str,
    max_chunk_size,
    batch_paragraphs: bool = True,
) -> Iterator[dict[str, Any]]:
    """
    Chunk the input text by paragraph while enabling exact text reconstruction.

    This function divides the given text data into smaller chunks based on the specified
    maximum chunk size. It ensures that when the generated chunks are concatenated, they
    reproduce the original text accurately. The tokenization process is handled by adapters
    compatible with the vector engine's embedding model, and the function can operate in
    either batch mode or paragraph mode, based on the `batch_paragraphs` flag.

    Parameters:
    -----------

        - data (str): The input text to be chunked.
        - max_chunk_size: The maximum allowed size for each chunk, in terms of tokens or
          words.
        - batch_paragraphs (bool): Flag indicating whether to yield each paragraph as a
          separate chunk. If set to False, individual paragraphs are yielded as they are
          processed. (default True)

    The last chunk is never a few words only: see ``_lengthen_short_end``.
    """
    chunk_index = 0
    # The chunk that is complete but waits: its end may have to go to a short rest of the text.
    waiting: list[_Sentence] = []
    current: list[_Sentence] = []

    for sentence in starmap(_Sentence, chunk_by_sentence(data, maximum_size=max_chunk_size)):
        if _size(current) > 0 and _size(current) + sentence.size > max_chunk_size:
            if waiting:
                yield _chunk(waiting, chunk_index)
                chunk_index += 1
            waiting, current = current, []

        current.append(sentence)

        # Handle end of paragraph
        if sentence.end_type in ("paragraph_end", "sentence_cut") and not batch_paragraphs:
            # For non-batch mode, yield each paragraph separately
            for complete in filter(None, (waiting, current)):
                yield _chunk(complete, chunk_index)
                chunk_index += 1
            waiting, current = [], []

    _lengthen_short_end(waiting, current, max_chunk_size)
    for complete in filter(None, (waiting, current)):
        yield _chunk(complete, chunk_index, is_last=complete is current)
        chunk_index += 1


class _Sentence(NamedTuple):
    paragraph_id: UUID
    text: str
    size: int
    end_type: str | None


def _size(sentences: list[_Sentence]) -> int:
    return sum(sentence.size for sentence in sentences)


def _lengthen_short_end(before: list[_Sentence], end: list[_Sentence], max_chunk_size: int) -> None:
    """Move sentences from the chunk before to an end that is too short to say anything.

    A few words such as "(source: system record)" are close to every short question, so as a
    chunk of their own they stand above the real answers. The end is short below a sixteenth
    of a chunk. It cannot simply join the chunk before, which is full.
    """
    short = max_chunk_size // 16
    while len(before) > 1 and _size(end) < short <= _size(before[:-1]):
        if _size(end) + before[-1].size > max_chunk_size:
            return
        end.insert(0, before.pop())


def _chunk(sentences: list[_Sentence], chunk_index: int, is_last: bool = False) -> dict[str, Any]:
    text = "".join(sentence.text for sentence in sentences)
    cut_type = sentences[-1].end_type or "default"
    return {
        "text": text,
        "chunk_size": _size(sentences),
        "chunk_id": uuid5(NAMESPACE_OID, text),
        "paragraph_ids": [sentence.paragraph_id for sentence in sentences],
        "chunk_index": chunk_index,
        "cut_type": "sentence_cut" if is_last and cut_type == "word" else cut_type,
    }
