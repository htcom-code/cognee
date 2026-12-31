"""The code in a graph as people see it: files, functions, routes, and packages from elsewhere.

The code graph pipeline stores what enola found under types of its own, without the identity
fields that make a node an entity. It has fourteen of them. A person is shown four: modules and
files, symbols, routes, and external dependencies. The others are findings about the code
(insights, flows, lint) or how it was read, and no things.
"""

import posixpath
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

# What a node of the code graph is to a person.
_KINDS = {
    "CodeModule": "file",
    "CodeFileReference": "file",
    "CodeSymbol": "symbol",
    "ApiEndpoint": "route",
    "ExternalDependency": "outside",
}
_TYPES = {"file": "file", "route": "route", "outside": "package"}

# Languages have more words than people need. A symbol of another kind (a variable, a constant,
# a section of a Markdown file) keeps the word that enola has for it.
_SYMBOL_TYPES = {
    "getter": "method",
    "struct": "class",
    "interface": "class",
    "type": "class",
    "enum": "class",
}

# Between the one that imports and what it imports, in the name of an import.
ARROW = " -> "


def get_symbol_type(word: str | None) -> str:
    """The word that people read for what enola calls a kind of symbol."""
    return _SYMBOL_TYPES.get(word, word) or "symbol"


@dataclass(frozen=True)
class CodePlace:
    """Where code is. A package from elsewhere is in the file that asks for it, if one does."""

    kind: str  # file, symbol, route or outside
    file: str | None = None
    line: int | None = None


@dataclass(frozen=True)
class CodePart:
    name: str
    type: str
    place: CodePlace
    repository: str
    note: str | None = None


@dataclass(frozen=True)
class Code:
    """``links`` are those that only the imports tell of. ``told_by`` has the imports of each
    package that no node stands for."""

    parts: dict[str, CodePart] = field(default_factory=dict)
    links: list[tuple[str, str, str]] = field(default_factory=list)
    told_by: dict[str, list[str]] = field(default_factory=dict)


def _facts(info: dict[str, Any]) -> dict[str, Any]:
    """What enola says about it beyond the common fields. Some graph stores keep it as JSON."""
    from cognee.modules.visualization.preprocessor import _coerce_json_value

    facts = _coerce_json_value(info.get("fact_properties"))
    return facts if isinstance(facts, dict) else {}


def _part(info: dict[str, Any]) -> CodePart:
    kind, name = _KINDS[info["type"]], info["name"]
    word = info.get("symbol_kind")
    if kind == "symbol" and word == "document":
        kind = "file"  # A Markdown file. Those of programs come as modules and file references.
    if kind == "outside":
        name = _facts(info).get("package_name") or name
    elif word == "section":
        name = _facts(info).get("title") or name  # And not "docs/guide.md#step-one".
    return CodePart(
        name=name,
        type=_TYPES.get(kind) or get_symbol_type(word),
        place=CodePlace(kind, info.get("file_path"), info.get("line")),
        repository=info.get("repo") or "",
        note=info.get("doc"),
    )


def is_told_backwards(a: str, b: str, label: str, infos: dict[str, dict[str, Any]]) -> bool:
    """Whether a relation reads the wrong way round: enola says of what is in a module that it
    ``declares`` the module. A Markdown file declares its sections, as it should."""
    return label == "declares" and infos[b].get("type") == "CodeModule"


def read_code(infos: dict[str, dict[str, Any]], triples: list[tuple[str, str, str]]) -> Code:
    """Pick the code out of a graph.

    An external dependency is stored once for every place that imports it, next to the package
    itself if the repository declares it. Here a package is one thing, connected with what
    imports it. An import of the repository's own code needs no thing: the files are connected
    without it. One of the standard library is none either: it comes with the language.
    """
    code = {node_id: info for node_id, info in infos.items() if info.get("type") in _KINDS}
    if not code:
        return Code()
    from cognee.tasks.code_graph.extract_code_graph import fact_node_id

    imports = {
        node_id: info
        for node_id, info in code.items()
        if info["type"] == "ExternalDependency"
        and ARROW in info["name"]
        and _facts(info).get("type") != "package"
    }
    parts = {node_id: _part(info) for node_id, info in code.items() if node_id not in imports}
    imported = {a: b for a, b, label in triples if a in imports and label == "imports"}
    links, told_by = [], defaultdict(list)

    for node_id, info in imports.items():
        source = _facts(info).get("source")
        if source == "stdlib":
            # Its link, if it has one, goes to a package that only shares the name.
            continue
        repository = info.get("repo") or ""
        importer, _, name = info["name"].partition(ARROW)
        package = imported.get(node_id)
        if package is None:
            if source != "external":
                continue
            # Used, but declared nowhere: no node stands for it, so its id is made of its name.
            package = str(fact_node_id(repository, "dependency", name))
            parts.setdefault(package, CodePart(name, "package", CodePlace("outside"), repository))
            told_by[package].append(node_id)
        elif package not in parts or parts[package].place.kind != "outside":
            continue
        file = info.get("file_path") or ""
        # An import named after a module stands for those of all its files, else for one file's.
        for kind, of in (
            ("module", importer),
            ("file_ref", file),
            ("module", posixpath.dirname(file) or "."),
        ):
            if (user := str(fact_node_id(repository, kind, of))) in parts:
                links.append((user, package, "imports"))
                break
    return Code(parts, links, dict(told_by))
