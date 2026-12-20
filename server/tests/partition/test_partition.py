"""The randomized partition suite. Run it with `make partition`.

To repeat one trial: make partition TRIAL=17
"""

import os
from collections import Counter
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.sync import engine
from tests.partition.invariants import find_violations, snapshot
from tests.partition.trial import Trial

TRIALS = 200
only = os.environ.get("TRIAL")  # The Makefile passes an empty string for all trials.


@pytest.mark.parametrize("number", [int(only)] if only else range(TRIALS))
def test_trial(
    number: int, server: httpx.Client, monkeypatch: pytest.MonkeyPatch, totals: Counter[str]
):
    trial = Trial(number, server, monkeypatch)
    repeat = f"seed {trial.seed}; repeat with: make partition TRIAL={number}"
    try:
        trial.run()
    except Exception as error:
        raise AssertionError(f"{repeat}\n{error!r}") from error
    violations = find_violations(trial.clients, trial.stats)
    totals.update(trial.stats)
    totals["trials"] += 1
    happened = {name for name, count in trial.stats.items() if count}
    conflicted = any(name.startswith("conflicts ") for name in happened)
    totals["trials with a conflict"] += conflicted
    totals["trials with an accepted resolution"] += "resolutions accepted" in happened
    totals["trials with a 409"] += "resolutions refused with 409" in happened
    assert not violations, "\n".join([repeat, *(f"{name}: {what}" for name, what in violations)])


@pytest.mark.skipif(bool(only), reason="needs every trial")
def test_the_trials_reached_every_case(totals: Counter[str]):
    """A suite that never meets a case proves nothing about it."""
    assert totals["trials"] == TRIALS
    for case in (
        "ops applied",
        "ops partial",
        "ops conflicted",
        "ops rejected",
        "requests lost",
        "responses lost",
        "resolutions accepted",
        "resolutions refused with 409",
        "conflicts open",
        "conflicts resolved",
        "conflicts superseded_by_delete",
        "conflicts superseded_by_edit",
        "forms saved after the record moved on",
        "edits with newer server data under pending ops",
        "quantity edits hiding another device's newer quantity",
    ):
        assert totals[case] > 0, f"no trial reached: {case}"
    # Counts of events can hide that a few trials did all the work.
    for case in (
        "trials with a conflict",
        "trials with an accepted resolution",
        "trials with a 409",
    ):
        assert totals[case] > TRIALS / 2, f"only {totals[case]} {case}"


def test_the_same_seeds_give_the_same_outcomes(
    server: httpx.Client, monkeypatch: pytest.MonkeyPatch
):
    """The second run reads every page backwards. Postgres may return rows in any order, but it
    rarely does, so two plain runs would nearly always agree even when a trial depends on it."""
    runs = []
    for _ in range(2):
        outcomes = []
        for number in range(20):
            trial = Trial(number, server, monkeypatch)
            trial.run()
            outcomes.append((number, dict(trial.stats), snapshot()))
        runs.append(outcomes)
        monkeypatch.setattr(engine, "read_feed", reversed_pages(engine.read_feed))
    for first, second in zip(*runs, strict=True):
        assert first == second


def reversed_pages(read_feed: Callable[..., Any]) -> Callable[..., Any]:
    def read(session: Any, since: int) -> Any:
        changes, cursor, has_more = read_feed(session, since)
        return changes[::-1], cursor, has_more

    return read
