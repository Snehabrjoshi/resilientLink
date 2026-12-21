# Contributing

## Setup

You need Docker, Node 22 or newer, Python 3.13 and `make`.

```
make install    # exact versions from the lockfiles, and Chromium for the browser tests
```

## Commands

| Command | What it does |
|---|---|
| `make dev` | Postgres, the API and the Vite dev server, at http://127.0.0.1:5173 (no service worker) |
| `make demo` | The production build, at http://127.0.0.1:4173 |
| `make test` | Server unit and integration tests, and client unit tests |
| `make partition` | The 200 randomized partition trials. Repeat one with `make partition TRIAL=17` |
| `make mutation-check` | Confirms that the partition suite catches deliberately broken variants |
| `make e2e` | Browser tests against the production build |
| `make lint`, `make typecheck` | ruff, eslint, mypy and tsc |
| `make verify` | Lint, type checks and every test suite above. Run it before every commit |
| `make demo-recording` | Rebuilds `docs/demo.gif` from the two-person demo test |

If port 5433 is taken, set `DB_PORT` for every command, for example `DB_PORT=5434 make verify`.

## Rules

- **[SPEC.md](SPEC.md) is the source of truth.** If a change would contradict it, or it turns out to be impossible or inconsistent, raise that before writing code.
- **Prefer plain, readable code.** Every decision should be one you can explain and defend.
- **The interface shows only things that work.** No placeholders and no mocked data.
- **Never write unsynced edits into `serverRecords`.** It holds only the last copy received from the server. What the user sees is computed in [view.ts](client/src/domain/view.ts).
- **Report only measured results.** Every test result or number in the README or a pull request must come from a command that was actually run.
- **Keep [DECISIONS.md](DECISIONS.md) current.** Add file references to it as code appears.
- **Tests never use port 4173, port 8000 or the `resilientlink` database.** Those belong to the demo, and a browser open on 4173 may hold real unsynced changes. The tests use their own ports, databases whose names end in `_test`, and the `dist-e2e` build folder.
