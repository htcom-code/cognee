"""What the code that serves a request adds to its row in the call log.

This module must stay import-light (stdlib only): the data layer imports it.
"""

from collections.abc import Iterable
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID, uuid4

# Why a call failed. "unknown": it is not recorded.
CallProblem = Literal[
    "notAllowed",
    "notFound",
    "badRequest",
    "tooMuch",
    "modelFailed",
    "tookTooLong",
    "serverFailed",
    "unknown",
]


@dataclass
class CurrentCall:
    id: UUID = field(default_factory=uuid4)
    dataset_ids: dict[UUID, None] = field(default_factory=dict)  # a set that keeps its order
    target: str | None = None
    target_id: UUID | None = None
    tenant_id: UUID | None = None
    # What went wrong on the way. It counts only if the call fails.
    problem: CallProblem | None = None


current_call: ContextVar[CurrentCall | None] = ContextVar("cognee_current_call", default=None)
# "web", "mcp" or "api" while a request is served, else None. The client says it of itself.
request_source: ContextVar[str | None] = ContextVar("cognee_request_source", default=None)


def note_call(
    *,
    dataset_ids: Iterable[UUID] = (),
    target: str | None = None,
    target_id: UUID | None = None,
    tenant_id: UUID | None = None,
    problem: CallProblem | None = None,
) -> None:
    """Say what the current request works on. Does nothing outside a recorded request."""
    call = current_call.get()
    if call is None:
        return
    call.dataset_ids.update(dict.fromkeys(dataset_ids))
    call.target = target or call.target
    call.target_id = target_id or call.target_id
    call.tenant_id = tenant_id or call.tenant_id
    call.problem = problem or call.problem
