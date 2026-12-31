"""Answering on the search page with the tools of the MCP servers that a person connected."""

import json
from collections.abc import Awaitable, Callable
from typing import Any

from openai import OpenAIError
from pydantic import BaseModel, Field

from cognee.infrastructure.databases.cache.models import FoundPassage, FoundPassages
from cognee.infrastructure.llm.exceptions import (
    ContentPolicyFilterError,
    LLMEmptyResponseError,
    LLMOutputTruncatedError,
    LLMPaymentRequiredError,
    LLMQuotaExceededError,
)
from cognee.infrastructure.llm.LLMGateway import LLMGateway
from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
from cognee.infrastructure.llm.prompts import read_query_prompt
from cognee.infrastructure.llm.utils import estimate_tokens
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.modules.integrations.mcp.errors import McpSourceError
from cognee.modules.integrations.mcp.use import UsableTool, list_tools
from cognee.modules.integrations.mcp.writes import Prepared, prepare, write_now
from cognee.modules.integrations.models import McpWrite
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.team_access import require_write_access
from cognee.shared.logging_utils import get_logger

logger = get_logger("answer_with_tools")

# litellm's errors are kinds of OpenAIError, for every provider.
MODEL_FAILURES = (
    OpenAIError,
    ContentPolicyFilterError,
    LLMEmptyResponseError,
    LLMOutputTruncatedError,
    LLMPaymentRequiredError,
    LLMQuotaExceededError,
)

_SYSTEM, _USER = "tools_answer_system.txt", "tools_answer_user.txt"


class ToolsNeeded(BaseModel):
    needed: bool = Field(description="Whether the question needs one of the tools.")


def _describe_param(name: str, schema: dict[str, Any], required: bool) -> str:
    kind = schema.get("enum") or schema.get("type")
    about = schema.get("description")
    told = [json.dumps(kind, ensure_ascii=False)] if kind else []
    told += ["required"] if required else []
    return f"  - {name} ({', '.join(told)}){f': {about}' if about else ''}"


def _describe_tool(name: str, tool: UsableTool) -> str:
    params = tool.schema.get("properties") or {}
    required = tool.schema.get("required") or []
    head = f"- `{name}` ({'writes' if tool.writes else 'reads'}) of {tool.integration.wish.name}"
    about = tool.about["about"]
    return "\n".join(
        [
            f"{head}: {about}" if about else head,
            *(_describe_param(key, schema, key in required) for key, schema in params.items()),
        ]
    )


def _name_tools(tools: list[UsableTool]) -> dict[str, UsableTool]:
    """Two sources may have tools of the same name."""
    sources = list(dict.fromkeys(tool.integration.provider for tool in tools))
    return {f"s{sources.index(tool.integration.provider) + 1}.{tool.name}": tool for tool in tools}


async def _describe_tools(user: User, tools: dict[str, UsableTool]) -> str:
    """The tools, and for a person who may not write, why none of them writes."""
    told = [_describe_tool(name, tool) for name, tool in tools.items()]
    try:
        await require_write_access(user, user.tenant_id)
    except PermissionDeniedError as error:
        told.append(
            "\nNothing can be written, created or changed at any service for this person, "
            f"whatever the service offers. The reason, as it is told to them: {error.message}"
        )
    return "\n".join(told)


async def _get_history(user: User, session_id: str | None) -> str:
    manager = get_session_manager()
    if session_id is None or not manager.is_available:
        return ""
    return await manager.get_session(
        user_id=str(user.id),
        session_id=session_id,
        last_n=manager.session_history_last_n,
        formatted=True,
        include_context=False,
    )


async def _need_tools(question: str, history: str, manifest: str) -> bool:
    with pipeline_stage("query"):
        answer = await LLMGateway.acreate_structured_output(
            text_input="\n\n".join(filter(None, [history, f"TOOLS\n{manifest}", question])),
            system_prompt=read_query_prompt("tools_needed_system.txt"),
            response_model=ToolsNeeded,
        )
    return answer.needed


class _Talk:
    """The prompt that grows with each result, cut to what the model takes."""

    def __init__(self, question: str, history: str, manifest: str, passages: list[FoundPassage]):
        from cognee.modules.retrieval.utils.completion import SessionPrompt
        from cognee.modules.retrieval.utils.fit_context import get_answer_room

        self.question, self.manifest, self.passages = question, manifest, passages
        self.session = SessionPrompt(history=history)
        self.results: list[str] = []
        self.room = get_answer_room()

    def _render(self, passages: list[FoundPassage], results: list[str]) -> str:
        found = "\n\n".join(one.text for one in passages) or "(nothing)"
        return "\n\n".join([f"# Knowledge base\n{found}", f"# Tools\n{self.manifest}", *results])

    def _fits(self, passages: list[FoundPassage], results: list[str]) -> bool:
        from cognee.modules.retrieval.utils.completion import build_completion_prompts

        if self.room is None:
            return True
        prompts = build_completion_prompts(
            query=self.question,
            context=self._render(passages, results),
            user_prompt_path=_USER,
            system_prompt_path=_SYSTEM,
            session=self.session,
        )
        return sum(estimate_tokens(prompt) for prompt in prompts) <= self.room

    def add_result(self, name: str, arguments: dict[str, Any], result: str) -> None:
        """A result that the model cannot take is not cut, which nobody would see, but refused."""
        head = f"# Result {len(self.results) + 1}: {name}"
        head += f" {json.dumps(arguments, ensure_ascii=False)}\n"
        if not self._fits([], [*self.results, head + result]):
            result = (
                f"ERROR: The result has {len(result)} characters, more than you can read. "
                "Ask for less, such as one thing instead of a list."
            )
        self.results.append(head + result)

    def fit(self) -> str:
        """The context, with as many of the passages as there is room for, the best first."""
        while self.passages and not self._fits(self.passages, self.results):
            self.passages = self.passages[:-1]
        return self._render(self.passages, self.results)


async def _run(
    tool: UsableTool, arguments: dict[str, Any], user: User, keeps: bool, prepared: list[Prepared]
) -> str:
    try:
        async with tool.integration.open_account(tool.credential) as link:
            if not tool.writes:
                answer = await link.call(tool.name, arguments)
                return json.dumps(answer, ensure_ascii=False)
            if tool.integration.wish.asks and not keeps:
                return (
                    "ERROR: Writing has to be approved, and this server keeps no conversations in "
                    "which it could wait for that. Nothing was written. Tell the person."
                )
            wanted = await prepare(tool, arguments, link)
            if tool.integration.wish.asks:
                prepared.append(wanted)
                return (
                    "Prepared, and not written yet. Do not call it again. The person sees it below "
                    "your answer and has to approve it first. Say that you prepared it and that it "
                    "waits for their approval, not that it was created, changed or saved."
                )
            done = await write_now(wanted, link, user)
            prepared.append(done)
            if done.state == "done":
                return f"Written. {done.answer}"
            return "ERROR: It was sent and no answer came. Do not send it again."
    except (McpSourceError, PermissionDeniedError) as error:
        return f"ERROR: {error.message}"


async def answer_with_tools(
    user: User,
    question: str,
    session_id: str | None,
    find_passages: Callable[[], Awaitable[FoundPassages]],
) -> tuple[FoundPassages, list[Prepared]] | None:
    """The answer, and what it wrote or wants to write. None when it takes no tools.

    Raises:
        MODEL_FAILURES: If it failed before anything was to be written.
    """
    tools = _name_tools(await list_tools(user))
    if not tools:
        return None
    from cognee.modules.retrieval.agentic_retriever import MAX_TOOL_STEPS, AgentStep
    from cognee.modules.retrieval.utils.completion import generate_completion

    manifest = await _describe_tools(user, tools)
    history = await _get_history(user, session_id)
    if not await _need_tools(question, history, manifest):
        return None
    found = await find_passages()
    talk = _Talk(question, history, manifest, found.passages)
    prepared: list[Prepared] = []
    # A model may repeat itself. What it writes is written once.
    written: set[tuple[str, str]] = set()

    async def ask(model: type, user_path: str = _USER, system_path: str = _SYSTEM) -> Any:
        return await generate_completion(
            query=question,
            context=talk.fit(),
            user_prompt_path=user_path,
            system_prompt_path=system_path,
            session=talk.session,
            response_model=model,
        )

    answer = None
    try:
        for _ in range(MAX_TOOL_STEPS):
            step = await ask(AgentStep)
            if step.tool_call is None:
                answer = step.final_answer
                break
            name, arguments = step.tool_call.tool_name, step.tool_call.arguments
            call = (name, json.dumps(arguments, sort_keys=True))
            if call in written:
                result = "ERROR: You called this already, with the same arguments. Go on."
            elif name in tools:
                if tools[name].writes:
                    written.add(call)
                result = await _run(tools[name], arguments, user, session_id is not None, prepared)
            else:
                result = "ERROR: There is no such tool."
            talk.add_result(name, arguments, result)
        if not answer or not answer.strip():
            answer = await ask(str, "context_for_question.txt", "answer_simple_question.txt")
    except MODEL_FAILURES:
        if not prepared:
            raise
        # What was written or asked for must be seen, with or without an answer.
        logger.exception("The model failed after it had used a tool that writes")
    return (
        FoundPassages(
            way="answer",
            answer=answer,
            passages=talk.passages,
            partly=len(talk.passages) < len(found.passages),
        ),
        prepared,
    )
