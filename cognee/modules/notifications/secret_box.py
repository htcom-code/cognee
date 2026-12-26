"""Passwords and tokens the server needs to send with, encrypted in a JSON column."""

import base64
import os
from typing import Any

from cognee.exceptions import CogneeConfigurationError
from cognee.modules.integrations.crypto import decrypt_credentials, encrypt_credentials


def lock(secret: str) -> dict[str, Any]:
    """Raises CogneeConfigurationError when the server has no key to encrypt with."""
    if not (os.getenv("INTEGRATION_CREDENTIALS_KEYS") or os.getenv("INTEGRATION_CREDENTIALS_KEY")):
        raise CogneeConfigurationError(
            message="This server cannot keep a password or token: set "
            "INTEGRATION_CREDENTIALS_KEYS in its environment.",
            name="CredentialsKeyMissingError",
        )
    ciphertext, nonce, version, key_id = encrypt_credentials({"secret": secret})
    return {
        "ciphertext": base64.b64encode(ciphertext).decode(),
        "nonce": base64.b64encode(nonce).decode(),
        "version": version,
        "key_id": key_id,
    }


def unlock(locked: dict[str, Any] | None) -> str | None:
    if locked is None:
        return None
    return decrypt_credentials(
        base64.b64decode(locked["ciphertext"]),
        base64.b64decode(locked["nonce"]),
        locked["version"],
        locked["key_id"],
    )["secret"]
