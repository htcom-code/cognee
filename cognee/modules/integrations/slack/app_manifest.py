"""What Slack asks for when an app is made "from a manifest"."""

from pathlib import Path

_PLACEHOLDER = "https://<host>"
# Read once. The comments are for who changes the file.
_MANIFEST = "".join(
    line
    for line in Path(__file__).with_name("app-manifest.yml").read_text("utf-8").splitlines(True)
    if line.strip() and not line.lstrip().startswith("#")
)


def write_manifest(address: str) -> str:
    """The manifest for the app of the server at this address, as text in YAML."""
    return _MANIFEST.replace(_PLACEHOLDER, address)
