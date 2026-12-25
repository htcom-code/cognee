"""The models a team may choose from, and the LLM config a choice results in.

The operator lists them in ``LLM_MODEL_CHOICES``, keys included, so a key never passes
through the API or the database: a team's choice is stored as the id of an entry.
"""

import json
import os
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator, model_validator

from cognee.infrastructure.llm.config import KNOWN_LLM_PROVIDERS, LLMConfig, get_llm_config

_KEYLESS_PROVIDERS = frozenset({"bedrock", "llama_cpp"})


class LLMModelChoice(BaseModel):
    """One entry of ``LLM_MODEL_CHOICES``. The fields mean what ``LLM_*`` mean."""

    # Not "extra": a misspelled "endpoint" would send documents to the provider's default one.
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    provider: str
    model: str = Field(min_length=1)
    endpoint: str = ""
    api_key: str = Field(default="", repr=False)
    api_version: str = ""
    # Not the server's LLM_ARGS: what one model needs, another provider may refuse.
    args: dict[str, Any] = Field(default={}, repr=False)

    @field_validator("provider")
    @classmethod
    def _known_provider(cls, provider: str) -> str:
        if provider not in KNOWN_LLM_PROVIDERS:
            raise ValueError(f"must be one of {', '.join(sorted(KNOWN_LLM_PROVIDERS))}")
        return provider

    @field_validator("args")
    @classmethod
    def _usable_context(cls, args: dict[str, Any]) -> dict[str, Any]:
        num_ctx = args.get("num_ctx", 1)
        if type(num_ctx) is not int or num_ctx < 1:
            raise ValueError("num_ctx must be a positive number of tokens")
        return args

    @model_validator(mode="after")
    def _has_key(self) -> "LLMModelChoice":
        # Never filled in from LLM_API_KEY: that key belongs to another endpoint.
        if not self.api_key.strip() and self.provider not in _KEYLESS_PROVIDERS:
            raise ValueError(f"api_key is required for provider {self.provider}")
        return self

    def to_llm_config(self) -> LLMConfig:
        """The server's config with this model. No fallback model: it is another provider's."""
        config = LLMConfig(
            llm_provider=self.provider,
            llm_model=self.model,
            llm_endpoint=self.endpoint,
            llm_api_key=self.api_key,
            llm_api_version=self.api_version or None,
            fallback_model="",
            fallback_endpoint="",
            fallback_api_key="",
        )
        # Set afterwards: LLMConfig would merge LLM_ARGS into a value it is given.
        config.llm_args = self.args
        if "num_ctx" in self.args:
            # Also what the chunks of this model are sized by; not to be set twice.
            config.ollama_num_ctx = self.args["num_ctx"]
        return config.fold_sampling_params_into_llm_args()


def get_llm_model_choices() -> dict[str, LLMModelChoice]:
    """The entries of ``LLM_MODEL_CHOICES`` by id, in their order. Empty when it is not set.

    Raises:
        ValueError: The variable cannot be used. The message never quotes it: it holds keys.
    """
    raw = os.getenv("LLM_MODEL_CHOICES", "").strip()
    if not raw:
        return {}
    try:
        choices = TypeAdapter(list[LLMModelChoice]).validate_python(json.loads(raw))
    except json.JSONDecodeError as error:
        raise ValueError(
            f"LLM_MODEL_CHOICES is not valid JSON (line {error.lineno}, column {error.colno})"
        ) from None
    except ValueError as error:
        problems = "; ".join(
            f"{'.'.join(map(str, problem['loc'])) or 'list'}: {problem['msg']}"
            for problem in error.errors(include_input=False, include_url=False)  # ty:ignore[unresolved-attribute]
        )
        raise ValueError(f"LLM_MODEL_CHOICES cannot be used: {problems}") from None
    by_id = {choice.id: choice for choice in choices}
    if len(by_id) != len(choices):
        raise ValueError("LLM_MODEL_CHOICES has the same id twice")
    if get_llm_config().structured_output_framework.lower() == "baml":
        raise ValueError("LLM_MODEL_CHOICES has no effect with STRUCTURED_OUTPUT_FRAMEWORK=baml")
    return by_id


def build_team_llm_config(team_id: UUID, analysis: str | None, answers: str | None) -> LLMConfig:
    """The LLM config of a team that chose a model for ``analysis``, ``answers`` or both.

    ``analysis`` is used for the extraction and summarization stages, ``answers`` for the query
    stage and for the calls outside any stage. What is not chosen stays the server's. A chosen
    entry the operator has removed since makes every call that needs it fail
    (``LLMConfig.require_available``), so that no document goes to a model the team did not
    choose.
    """
    choices = get_llm_model_choices()
    server = get_llm_config()

    def chosen(choice_id: str) -> LLMConfig:
        if choice_id in choices:
            return choices[choice_id].to_llm_config()
        config = server.model_copy(update={"llm_api_key": None})
        config._unavailable_choice = choice_id
        return config

    def stage(name: str, choice_id: str | None) -> LLMConfig:
        return chosen(choice_id) if choice_id else server.stage_config(name).model_copy()

    base = chosen(answers) if answers else server.model_copy()
    stages = {
        "extraction": stage("extraction", analysis),
        "summarization": stage("summarization", analysis),
        "query": stage("query", answers),
    }
    for config in (base, *stages.values()):
        config._team_id = team_id
        config._team_stages = stages
    return base
