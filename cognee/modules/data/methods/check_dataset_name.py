from fastapi import status

from cognee.exceptions import CogneeValidationError


class InvalidDatasetNameError(CogneeValidationError, ValueError):
    error_code = "invalid_name"

    def __init__(self) -> None:
        super().__init__(
            message="Dataset name cannot contain spaces or dots.",
            name="InvalidDatasetNameError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class DatasetNameTakenError(CogneeValidationError):
    error_code = "name_taken"

    def __init__(self) -> None:
        super().__init__(
            message="You already have a dataset of this name.",
            name="DatasetNameTakenError",
            status_code=status.HTTP_409_CONFLICT,
        )


def check_dataset_name(dataset_name: str) -> None:
    """Raises InvalidDatasetNameError for a name that no run could write to."""
    if "." in dataset_name or " " in dataset_name:
        raise InvalidDatasetNameError()
