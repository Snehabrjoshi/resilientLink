"""Proves the partition suite can fail. Run it with `make mutation-check`.

Each test breaks one thing and expects the suite to report the invariant that describes
the damage. Expecting any failure would not be enough: a crash would also count.

The first three break the server. The last breaks the simulated client, in the way a real
client bug would: it sends a base_version newer than what was on screen. The server cannot
detect that, so only the record of what was on screen can.
"""

from collections import Counter
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from sqlalchemy import text

from app.db import engine as database
from app.sync import engine, rules
from app.sync.rules import Decision
from tests.conftest import TEST_URL
from tests.partition.client import Key, SimClient
from tests.partition.invariants import NO_BLIND_QUANTITY, NO_DUPLICATES, find_violations
from tests.partition.trial import Trial
from tests.support import create_test_database

pytestmark = pytest.mark.mutation
TRIALS = 40


def broken_invariants(server: httpx.Client, patch: pytest.MonkeyPatch) -> Counter[str]:
    """How many trials broke each invariant."""
    found: Counter[str] = Counter()
    for number in range(TRIALS):
        trial = Trial(number, server, patch)
        trial.run()
        found.update({name for name, _ in find_violations(trial.clients, trial.stats)})
    print(f"\n{TRIALS} trials; trials that broke each invariant: {dict(found)}")
    return found


def test_the_unbroken_code_passes_the_same_trials(
    server: httpx.Client, monkeypatch: pytest.MonkeyPatch
):
    assert not broken_invariants(server, monkeypatch)


@pytest.fixture
def without_primary_key(server: httpx.Client) -> Iterator[None]:
    """The key is a second defence against duplicates. With it in place, a server without
    the idempotency check would return errors instead of writing duplicates."""
    with database.begin() as connection:
        connection.execute(text("ALTER TABLE operations DROP CONSTRAINT operations_pkey CASCADE"))
    yield
    database.dispose()
    create_test_database(TEST_URL)


@pytest.mark.usefixtures("without_primary_key")
def test_idempotency_disabled(server: httpx.Client, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(engine, "stored_result", lambda session, op_id: None)
    assert broken_invariants(server, monkeypatch)[NO_DUPLICATES]


def test_quantity_as_last_write_wins(server: httpx.Client, monkeypatch: pytest.MonkeyPatch):
    real = rules.decide_field

    def last_write_wins(field: str, incoming: Any, current: Any, *, foreign_change: bool) -> Any:
        if field == "quantity_available":
            return Decision.MATCH if incoming == current else Decision.APPLY
        return real(field, incoming, current, foreign_change=foreign_change)

    monkeypatch.setattr(rules, "decide_field", last_write_wins)
    assert broken_invariants(server, monkeypatch)[NO_BLIND_QUANTITY]


def test_version_check_skipped(server: httpx.Client, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(engine, "foreign_fields", lambda session, op: set())
    assert broken_invariants(server, monkeypatch)[NO_BLIND_QUANTITY]


def test_client_claims_to_have_seen_a_hidden_value(
    server: httpx.Client, monkeypatch: pytest.MonkeyPatch
):
    def newest_version(client: SimClient, key: Key) -> int:
        copy = client.records.get(key)
        return copy["version"] if copy else 0

    monkeypatch.setattr(SimClient, "base_version", newest_version)
    assert broken_invariants(server, monkeypatch)[NO_BLIND_QUANTITY]
