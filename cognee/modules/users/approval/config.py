import os


def account_approval_enabled() -> bool:
    """Whether ACCOUNT_APPROVAL is on. Any value but true, false or empty raises."""
    value = os.getenv("ACCOUNT_APPROVAL", "").strip().lower()
    if value not in ("", "true", "false"):
        raise ValueError(f"ACCOUNT_APPROVAL takes true or false, got {value!r}")
    return value == "true"
