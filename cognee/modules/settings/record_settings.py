from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.databases.vector import get_vectordb_config
from cognee.infrastructure.llm import get_llm_config
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import SettingEvent


def _read() -> dict[str, dict[str, str]]:
    llm, vector = get_llm_config(), get_vectordb_config()
    return {
        "LLM": {
            "provider": llm.llm_provider,
            "model": llm.llm_model,
            "api_key": llm.llm_api_key,
        },
        "vector database": {
            "provider": vector.vector_db_provider,
            "url": vector.vector_db_url,
            "api_key": vector.vector_db_key,
        },
    }


@asynccontextmanager
async def record_changed_settings(requester: User) -> AsyncIterator[None]:
    """Write what the block changes in the server's own settings to the audit record."""
    from cognee.modules.users.approval.history import record_setting

    before = _read()
    yield
    async with get_relational_engine().get_async_session() as session:
        for subject, after in _read().items():
            event = SettingEvent("settings_changed", requester, subject)
            record_setting(session, event, before[subject], after)
        await session.commit()
