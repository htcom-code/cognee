import unicodedata


def compose_text(text: str) -> str:
    """``text`` with its characters in composed form (Unicode NFC).

    The same Korean syllable or accented letter can be written as one code point or as its
    parts, and macOS hands out the parts, most visibly in file names. The two look alike but
    differ to embedding models, keyword matching and node ids, so what enters memory and
    what is asked of it are both composed.
    """
    return unicodedata.normalize("NFC", text)
