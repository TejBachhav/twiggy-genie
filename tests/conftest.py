from __future__ import annotations

import os
import tempfile
from pathlib import Path

# Point tests at an isolated temporary SQLite database before importing backend modules
_TEST_TMP = Path(tempfile.mkdtemp(prefix="twiggy_pytest_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_TEST_TMP / 'test_twiggy.db').as_posix()}"
os.environ["ORDER_SIMULATOR_INTERVAL_SECONDS"] = "1"
os.environ["CONFIRMATION_TTL_SECONDS"] = "120"
os.environ["JWT_SECRET"] = "pytest-twiggy-secret-key"

import pytest
from fastapi.testclient import TestClient

from backend.app.core.config import get_settings

get_settings.cache_clear()

from backend.app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
