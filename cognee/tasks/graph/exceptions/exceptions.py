from fastapi import status

from cognee.exceptions import (
    CogneeConfigurationError,
    CogneeSystemError,
    CogneeValidationError,
)


class InvalidDataChunksError(CogneeValidationError):
    def __init__(self, detail: str):
        super().__init__(
            message=f"Invalid data_chunks: {detail}",
            name="InvalidDataChunksError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class InvalidGraphModelError(CogneeValidationError):
    def __init__(self, got):
        super().__init__(
            message=f"graph_model must be a subclass of BaseModel (got {got}).",
            name="InvalidGraphModelError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class InvalidOntologyAdapterError(CogneeConfigurationError):
    def __init__(self, got):
        super().__init__(
            message=f"ontology_adapter lacks required interface (got {got}).",
            name="InvalidOntologyAdapterError",
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


class InvalidChunkGraphInputError(CogneeValidationError):
    def __init__(self, detail: str):
        super().__init__(
            message=f"Invalid chunk inputs or LLM Chunkgraphs: {detail}",
            name="InvalidChunkGraphInputError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class InvalidReferenceTypeError(CogneeValidationError):
    def __init__(self, detail: str):
        super().__init__(
            message=detail,
            name="InvalidReferenceTypeError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class GraphExtractionAnswerTooLongError(CogneeSystemError):
    """The model's graph for a piece of a document did not fit in its answer, and
    extracting the piece in parts did not help or was not possible.

    ``reason`` says why no further split was tried. The web UI matches the first
    sentence of the message (``errorText.ts``).
    """

    def __init__(
        self,
        document_name: str | None,
        model: str,
        prompt_tokens: int | None,
        completion_tokens: int | None,
        reason: str,
    ):
        super().__init__(
            message=(
                f"The answer of model {model} did not fit while extracting the graph of "
                f"document '{document_name}'. Its last try ended for length after "
                f"{completion_tokens} answer tokens on a prompt of {prompt_tokens} tokens; "
                f"{reason}."
            ),
            name="GraphExtractionAnswerTooLongError",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            remediation=(
                "Give the model a larger context window or output limit, or lower "
                "DEFAULT_CHUNK_SIZE, then process the document again."
            ),
        )
