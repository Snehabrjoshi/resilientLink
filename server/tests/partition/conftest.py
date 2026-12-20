from collections import Counter

import pytest

TOTALS_KEY = pytest.StashKey[Counter[str]]()


@pytest.fixture(scope="session")
def totals(request: pytest.FixtureRequest) -> Counter[str]:
    """What all trials did together. Printed at the end of the run."""
    return request.config.stash.setdefault(TOTALS_KEY, Counter())


def pytest_terminal_summary(
    terminalreporter: pytest.TerminalReporter, config: pytest.Config
) -> None:
    totals = config.stash.get(TOTALS_KEY, None)
    if totals:
        terminalreporter.section("what the trials did")
        for name, count in sorted(totals.items()):
            terminalreporter.write_line(f"{count:>7}  {name}")
