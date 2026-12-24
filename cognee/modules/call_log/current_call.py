"""What the code that serves a request adds to its row in the call log.

This module must stay import-light (stdlib only): the data layer imports it.
"""

from collections.abc import Iterable
from contextvars import ContextVar
from dataclasses import dataclass, field
from uuid import UUID


@dataclass
class CurrentCall:
    dataset_ids: dict[UUID, None] = field(default_factory=dict)  # a set that keeps its order
    target: str | None = None
    target_id: UUID | None = None
    tenant_id: UUID | None = None


current_call: ContextVar[CurrentCall | None] = ContextVar("cognee_current_call", default=None)


def note_call(
    *,
    dataset_ids: Iterable[UUID] = (),
    target: str | None = None,
    target_id: UUID | None = None,
    tenant_id: UUID | None = None,
) -> None:
    """Say what the current request works on. Does nothing outside a recorded request."""
    call = current_call.get()
    if call is None:
        return
    call.dataset_ids.update(dict.fromkeys(dataset_ids))
    call.target = target or call.target
    call.target_id = target_id or call.target_id
    call.tenant_id = tenant_id or call.tenant_id
