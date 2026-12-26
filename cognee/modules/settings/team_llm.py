"""The models a team chose, stored as a configuration that the team itself owns."""

from uuid import UUID

from fastapi import status
from pydantic import BaseModel

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.llm.config import LLMConfig
from cognee.infrastructure.llm.model_choices import build_team_llm_config, get_llm_model_choices
from cognee.modules.users.methods.get_principal_configuration import (
    get_principal_all_configuration,
)
from cognee.modules.users.methods.store_principal_configuration import (
    store_principal_configuration,
)
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import SettingEvent

_NAME = "team_llm"


class TeamLlmChoice(BaseModel):
    """Ids of ``LLM_MODEL_CHOICES``; None is the server's own model."""

    analysis: str | None = None
    answers: str | None = None


async def get_team_llm_choice(tenant_id: UUID) -> TeamLlmChoice:
    for record in await get_principal_all_configuration(tenant_id):
        if record["name"] == _NAME:
            return TeamLlmChoice.model_validate(record["configuration"])
    return TeamLlmChoice()


async def set_team_llm_choice(tenant_id: UUID, choice: TeamLlmChoice, requester: User) -> None:
    """Store the team's choice. It counts from the next request or dataset run on.

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the team.
        CogneeValidationError: If the server does not offer a chosen model.
    """
    from cognee.modules.users.approval.history import record_team_setting
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    choices = get_llm_model_choices()
    for choice_id in (choice.analysis, choice.answers):
        if choice_id is not None and choice_id not in choices:
            raise CogneeValidationError(
                message=f"This server does not offer the model '{choice_id}'.",
                name="CogneeValidationError",
                status_code=status.HTTP_400_BAD_REQUEST,
            )
    before = await get_team_llm_choice(tenant_id)
    await store_principal_configuration(tenant_id, _NAME, choice.model_dump())
    await record_team_setting(
        tenant_id,
        SettingEvent("team_settings_changed", requester, "LLM"),
        before.model_dump(),
        choice.model_dump(),
    )


async def get_team_llm_config(tenant_id: UUID | None) -> LLMConfig | None:
    """The LLM config of the team's choice, or None when the server's applies."""
    if tenant_id is None:
        return None
    choice = await get_team_llm_choice(tenant_id)
    if choice.analysis is None and choice.answers is None:
        return None
    return build_team_llm_config(tenant_id, choice.analysis, choice.answers)
