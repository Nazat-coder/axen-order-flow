import pytest
from pydantic import ValidationError

from app.config import Settings


def test_development_generates_a_random_secret_for_placeholder() -> None:
    first = Settings(
        _env_file=None,
        app_env="development",
        jwt_secret="replace-with-at-least-32-random-characters",
    )
    second = Settings(
        _env_file=None,
        app_env="development",
        jwt_secret="replace-with-at-least-32-random-characters",
    )

    assert len(first.jwt_secret) >= 32
    assert first.jwt_secret != second.jwt_secret


def test_production_requires_an_explicit_strong_secret() -> None:
    with pytest.raises(ValidationError, match="JWT_SECRET"):
        Settings(_env_file=None, app_env="production", jwt_secret="")
    with pytest.raises(ValidationError, match="at least 32 characters"):
        Settings(_env_file=None, app_env="production", jwt_secret="short")


def test_comma_separated_and_json_cors_origins_are_supported() -> None:
    comma_separated = Settings(
        _env_file=None,
        jwt_secret="x" * 48,
        cors_origins="https://one.example,https://two.example",
    )
    json_list = Settings(
        _env_file=None,
        jwt_secret="x" * 48,
        cors_origins='["https://one.example","https://two.example"]',
    )

    assert comma_separated.cors_origins == json_list.cors_origins
