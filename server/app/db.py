"""Database connection. The default URL is the Docker Compose database."""

import os
from collections.abc import Iterator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

DEFAULT_URL = "postgresql+psycopg://resilientlink:resilientlink@127.0.0.1:5433/resilientlink"


def make_engine() -> Engine:
    # READ COMMITTED matters: each statement after the advisory lock must see everything
    # that the previous lock holder committed.
    url = os.environ.get("DATABASE_URL", DEFAULT_URL)
    return create_engine(url, isolation_level="READ COMMITTED", pool_pre_ping=True)


engine = make_engine()


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
