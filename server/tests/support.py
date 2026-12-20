"""A throwaway database and a live API server, shared by the test suites."""

import os
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager

import httpx
import uvicorn
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from alembic import command


def database_url(name: str) -> str:
    """DB_PORT selects another Postgres, as in docker-compose.yml."""
    port = os.environ.get("DB_PORT", "5433")
    return f"postgresql+psycopg://resilientlink:resilientlink@127.0.0.1:{port}/{name}"


def create_test_database(url: str) -> None:
    """Drops and recreates the database, so it must never be the real one."""
    target = make_url(url)
    name = target.database or ""
    if not name.endswith("_test"):
        raise RuntimeError(f"refusing to reset {name!r}: its name must end in _test")
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    admin.dispose()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    command.upgrade(Config(os.path.join(root, "alembic.ini")), "head")


@contextmanager
def live_server() -> Iterator[httpx.Client]:
    """The real app on a real port, in this process so tests can patch the engine."""
    from app.main import app

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="critical"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        if not thread.is_alive():
            raise RuntimeError("the test server did not start")
        time.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30) as client:
        yield client
    server.should_exit = True
    thread.join()


def truncate() -> None:
    from app.db import engine

    with engine.begin() as connection:
        connection.execute(
            text(
                "TRUNCATE requests, supplies, operations, conflicts, changes "
                "RESTART IDENTITY CASCADE"
            )
        )
