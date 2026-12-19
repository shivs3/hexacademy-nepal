"""Small helpers for list endpoints' query parameters."""

from rest_framework.exceptions import ValidationError


def choice_param(request, name: str, choices, default: str | None = None) -> str | None:
    """The query parameter if it is one of ``choices``; 400 for anything else, ``default`` when absent."""
    value = request.query_params.get(name, "").strip()
    if not value:
        return default
    if value not in choices:
        raise ValidationError({name: f"Choose one of: {', '.join(choices)}."})
    return value


def search_param(request, name: str = "search", max_length: int = 100) -> str:
    return request.query_params.get(name, "").strip()[:max_length]
