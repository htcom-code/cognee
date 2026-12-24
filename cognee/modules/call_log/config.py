from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class CallLogConfig(BaseSettings):
    # Days a row is kept. Unset, rows are kept until they are deleted by hand.
    call_log_retention_days: int | None = Field(default=None, ge=1)

    model_config = SettingsConfigDict(extra="ignore", env_ignore_empty=True)


@lru_cache
def get_call_log_config() -> CallLogConfig:
    return CallLogConfig()
