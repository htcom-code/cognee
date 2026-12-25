"""A UI on another origin than the API can use every route."""

from fastapi.middleware.cors import CORSMiddleware


def test_cors_allows_the_method_of_every_route():
    from cognee.api.client import app

    cors = next(entry for entry in app.user_middleware if entry.cls is CORSMiddleware)
    allowed = set(cors.kwargs["allow_methods"])
    used = {method for operations in app.openapi()["paths"].values() for method in operations}

    assert "patch" in used
    assert {method.upper() for method in used} <= allowed
