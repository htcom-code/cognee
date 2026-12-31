"""Places in the code of a dataset's repositories, as the search page shows them."""

from typing import Any

from cognee.context_global_variables import set_database_global_context_variables
from cognee.modules.data.models import Dataset

from .code_retriever import read_facts_of_file

# What a person looks for, and what is among the things of a dataset. Flows, findings and lint
# are about these, and no places of their own.
SEARCHED_KINDS = ("symbol", "route", "module")
# In its file there are also imports, and what it stores and calls.
_KINDS_OF_FILE = (*SEARCHED_KINDS, "dependency", "storage", "service")

_SYMBOLS = {
    **dict.fromkeys(("function", "method", "getter"), "function"),
    **dict.fromkeys(("class", "struct", "interface", "type", "enum"), "class"),
}
_KINDS = {"module": "module", "route": "route"}


def describe_place(fact: dict[str, Any]) -> dict[str, Any]:
    """A fact or a hit of the code retriever as a place."""
    kind, name = fact["kind"], fact["name"]
    if kind == "dependency":
        # "orders -> json" in the file of the orders.
        name = name.rpartition(" -> ")[2]
    return {
        "id": fact["id"],
        "kind": _SYMBOLS.get(fact.get("symbol_kind")) or _KINDS.get(kind, "other"),
        "name": name,
        "file": fact.get("file") or "",
        "line": fact.get("line"),
        "about": fact.get("doc"),
    }


async def list_places_of_file(dataset: Dataset, file: str) -> list[dict[str, Any]]:
    """All that is known of one file, from its top to its end; first what has no line."""
    async with set_database_global_context_variables(dataset.id, dataset.owner_id):
        facts = await read_facts_of_file(file, _KINDS_OF_FILE)
    facts.sort(key=lambda fact: (fact.get("repo") or "", fact.get("line") or 0))
    return [describe_place(fact) for fact in facts]
