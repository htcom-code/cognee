"""What models were used for and what it cost, with prices that administrators set by hand.

A cost is counted when a model is used, from the price list of the server (``usage_tracking``),
and stored as 0 for a model that is not on it. So here a stored 0 says nothing: it is counted
again from the tokens, which also gives a price set later to what was used before. A cost is
None, never 0, where there is no price.
"""

from sqlalchemy import Row, and_, case, func, select

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

from .models import SessionModelUsage, SessionRecord
from .usage_tracking import estimate_cost_usd, has_price

_NAME = "model_prices"

# US dollars for a million tokens, as {"read": ..., "wrote": ...}.
Price = dict[str, float]


class PriceKnownError(CogneeValidationError):
    """The server has a price for the model, which counts."""

    error_code = "price_known"

    def __init__(self):
        super().__init__(
            "The server knows the price of this model.", "PriceKnownError", 409, log=False
        )


async def _get_prices() -> dict[str, Price]:
    prices, _ = await read_server_setting(_NAME)
    # The server may have learned the price of a model since.
    return {model: price for model, price in prices.items() if not has_price(model)}


async def set_price(model: str, price: Price | None, requester: User) -> None:
    """Set the price of a model for the whole server, or take it away with None.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        PriceKnownError: If the server has a price for the model.
    """
    await require_administrator(requester)
    if has_price(model):
        raise PriceKnownError()

    def change(prices: dict[str, Price]) -> dict[str, Price]:
        prices.pop(model, None)
        return prices if price is None else {**prices, model: price}

    event = SettingEvent("settings_changed", requester, subject=model, part=model)
    await change_server_setting(_NAME, change, event)


def _count_cost(used: Row, price: Price | None) -> float | None:
    if has_price(used.model):
        return used.cost + estimate_cost_usd(used.model, used.uncounted_read, used.uncounted_wrote)
    if price is not None:
        return (used.read * price["read"] + used.wrote * price["wrote"]) / 1_000_000
    # What was counted while the model was still on the price list.
    return None if used.uncounted_read or used.uncounted_wrote else used.cost


async def list_model_use(*conditions) -> list[dict]:
    """What each model was used for in the sessions that ``conditions`` select, most used first.

    Embedding models are among them: they are a part of what a conversation costs.
    """
    usage = SessionModelUsage
    uncounted = usage.cost_usd == 0
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(
                usage.model,
                func.count().label("conversations"),
                func.sum(usage.tokens_in).label("read"),
                func.sum(usage.tokens_out).label("wrote"),
                func.sum(usage.cost_usd).label("cost"),
                func.sum(case((uncounted, usage.tokens_in), else_=0)).label("uncounted_read"),
                func.sum(case((uncounted, usage.tokens_out), else_=0)).label("uncounted_wrote"),
            )
            .join(
                SessionRecord,
                and_(
                    usage.session_id == SessionRecord.session_id,
                    usage.user_id == SessionRecord.user_id,
                ),
            )
            .where(*conditions)
            .group_by(usage.model)
            .order_by(func.sum(usage.tokens_in + usage.tokens_out).desc(), usage.model)
        )
        used = rows.all()
    prices = await _get_prices()
    return [
        {
            "model": one.model,
            "conversations": one.conversations,
            "read": one.read,
            "wrote": one.wrote,
            "cost": _count_cost(one, prices.get(one.model)),
            "price": prices.get(one.model),
        }
        for one in used
    ]


async def get_session_cost(record: SessionRecord) -> float | None:
    """None when one of the models used has no price: a sum without it would be too low."""
    costs = [
        one["cost"]
        for one in await list_model_use(
            SessionRecord.user_id == record.user_id,
            SessionRecord.session_id == record.session_id,
        )
    ]
    return None if None in costs else sum(costs)
