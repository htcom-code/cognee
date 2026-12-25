from cognee.shared.logging_utils import get_logger

from .accounts import count_datasets_without_team
from .administrators import ensure_administrator
from .config import account_approval_enabled

logger = get_logger("account_approval")


async def prepare_account_approval(can_log_in: bool) -> None:
    """Fail the boot, not every later request, when ACCOUNT_APPROVAL cannot work.

    Raises:
        ValueError: If the setting is wrong, authentication is off, or nobody could approve.
    """
    from cognee.modules.users.methods.get_authenticated_user import REQUIRE_AUTHENTICATION

    if not account_approval_enabled():
        return
    if not REQUIRE_AUTHENTICATION:
        raise ValueError(
            "ACCOUNT_APPROVAL needs authentication. Remove REQUIRE_AUTHENTICATION=false and "
            "ENABLE_BACKEND_ACCESS_CONTROL=false, or turn it off."
        )
    await ensure_administrator(can_log_in)


async def report_datasets_without_team() -> None:
    """They are left alone, but nobody works outside of a team while the setting is on."""
    if account_approval_enabled() and (count := await count_datasets_without_team()):
        logger.warning(
            "%d datasets belong to no team. Nobody can reach them while ACCOUNT_APPROVAL is on.",
            count,
        )
