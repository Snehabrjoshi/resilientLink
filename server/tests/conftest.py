import os

# Before anything imports app.db, which reads it once.
TEST_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://resilientlink:resilientlink@127.0.0.1:5433/resilientlink_test",
)
os.environ["DATABASE_URL"] = TEST_URL

from collections.abc import Iterator  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402

from tests.support import create_test_database, live_server, truncate  # noqa: E402


@pytest.fixture(scope="session")
def server() -> Iterator[httpx.Client]:
    create_test_database(TEST_URL)
    with live_server() as client:
        yield client


@pytest.fixture
def api(server: httpx.Client) -> httpx.Client:
    """The live server with empty tables."""
    truncate()
    return server
