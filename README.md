# ResilientLink

A shared logbook for disaster responders that works fully offline and, when the connection returns, merges what is safe to merge and asks a person about the rest.

> **This is a portfolio prototype, not an emergency system.** It demonstrates offline-first sync and conflict handling. It has no login, names are not verified, and it has never been used in the field. Do not rely on it in a real emergency.

## What is tested

The main evidence is a randomized suite. In each trial, three simulated clients edit the same few records through the real API and a real Postgres, going offline at random. Some requests are lost before the server sees them, and some answers are lost after it has saved. Every trial must then satisfy all of these:

| Invariant | Meaning |
|---|---|
| No duplicates | Each operation is in the log exactly once, however often it was sent |
| Every edit accounted for | Each changed field was applied, already matched, went to a conflict, or was rejected with a reason |
| The log explains the state | Replaying the log gives exactly the records in the database |
| No blind quantity overwrite | A quantity never replaces another device's value that its author had not seen |
| Convergence | Every client ends with the same data as the server |

| Command | Result |
|---|---|
| `make partition` | **200 of 200 trials passed.** All 200 had at least one conflict, 195 had a resolution that was accepted, and 192 had one that was correctly refused (409) because the data had moved on |
| `make mutation-check` | **4 of 4 broken variants were caught**, by the invariant that describes the damage. The unbroken code passes the same 40 trials |
| `make test` | 119 server tests and 53 client tests passed |
| `make e2e` | 13 browser tests passed, against the production build |

The broken variants show that the suite can fail. They are: no idempotency check, quantity as last write wins, no version check, and a client that claims to have seen a value it was hiding.

The trials are seeded, so they are the same every time. `make partition TRIAL=17` repeats a single one.

## Demo

![Two browsers side by side. Maya and Sam edit the same supply and request while offline, sync, and resolve the two conflicts.](docs/demo.gif)

Recorded from the real run of [demo.spec.ts](client/e2e/demo.spec.ts) against the production build, with two separate browser contexts. Only the captions are added, and the run is slowed down to be readable. Make it again with `make demo-recording`.

## Quick start

You need Docker, Node 22 or newer, Python 3.13 and `make`.

```
make install    # exact versions from the lockfiles, and Chromium for the tests
make demo       # the production build, at http://127.0.0.1:4173
```

To play two people, use two **separate browser profiles**, or one normal and one private window. Two ordinary windows share their storage and act as one device.

`make verify` runs every check. It uses its own databases, ports and build folder, so it does not touch the demo's data. If port 5433 is taken, set `DB_PORT` for every command, for example `DB_PORT=5434 make verify`.

## How sync works

```mermaid
sequenceDiagram
    participant P as Person
    participant Q as Browser (IndexedDB)
    participant S as Server (Postgres)
    P->>Q: Edit. Queued with op_id and the version on screen
    Note over Q: Screen = last server copy + queued edits
    Q->>S: POST /sync with up to 100 operations and a cursor
    Note over S: One transaction, under one lock
    S->>S: Seen this op_id? Return the stored result
    S->>S: Did another device change this field since that version?
    S->>S: No: apply. Yes: merge or open a conflict
    S-->>Q: Results, and every change after the cursor
    Note over Q: Store changes, remove answered operations and move the cursor, in one transaction
    P->>S: Resolve a conflict (needs a connection)
```

- **Edits are operations, not copies.** Each one holds only the changed fields and the version the person was looking at. Client clocks are shown but never compared.
- **A lost answer is harmless.** The client sends the same operation again, and the server returns the first result.
- **Nothing is overwritten on the client.** Unsynced edits are never written into the server copy. What you see is worked out from both, in [view.ts](client/src/domain/view.ts).
- **Everything stays in the log.** The history of a record, including values that lost, comes from that log.

The reasons and the alternatives are in [DECISIONS.md](DECISIONS.md).

## Conflict rules

These apply only when another device changed the **same field** since the version the person saw. Edits to different fields always both land.

| Field | Rule | Why |
|---|---|---|
| Notes, location, supply name | Last to sync wins; the log keeps both | Annoying to lose, not dangerous |
| Status | Applied if it moves forward, otherwise flagged | Progress must not silently reverse |
| Quantity left | **Always flagged, even when equal** | Two people each taking 5 from 20 both write 15, but 10 remain |
| Assigned to | Flagged if different | Two teams could go to one request |
| Number of people, urgency | Flagged if different | Both reassessments need to be seen |
| Need, coordinates | Flagged if different | The wrong help, or the wrong place |
| Deleting a record someone else changed | Flagged | The person deleting had not seen the change |
| Editing a record someone else deleted | Flagged; the whole edit can be restored | The edit may show that it is still needed |

Until someone resolves a conflict, the record keeps the server's value.

## What breaks, and why

**By design**
- **Two people who log the same family create two records.** Retries never create duplicates, but nothing recognises that two reports describe the same people.
- **Over-promising is found after sync, not prevented.** Two offline people can both promise the last 20 cots. The conflict appears when the second one syncs.
- **"Last write wins" means last to sync.** Someone who wrote notes on Monday and synced on Friday replaces notes from Wednesday, because client clocks are not trusted.
- **Resolving needs a connection and an empty queue.** This avoids conflicts about conflicts.
- **Names are labels.** Anyone can type any name, so the history shows claimed authors.

**In the tests**
- **The partition suite uses simulated Python clients.** It tests the server's protocol. The Playwright tests cover the real client, with far fewer cases.
- **The browser tests run only in Chromium.** Safari and Firefox are untested.

**In the browser**
- **The map may be blank offline.** Its pictures come from OpenStreetMap. Pins, records and typed coordinates still work.
- **Unsynced changes exist in one browser only.** Clearing its site data loses them. The app asks the browser to keep them, which it may refuse.
- **A power cut can still lose a save, but the window is small.** The app asks for strict durability, so a form closes only after the browser has told the system to flush the change to the disk. By default, the change could wait in memory for a few seconds. The disk's own cache can still lose it: on a Mac, Chromium does not wait for the disk to empty that cache. The setting is tested, but a real power cut is not.

**At scale** (predictions, not measurements)
- Every sync takes the same lock, so many busy clients would queue behind each other.
- Lists and the first sync are not paged on screen, so thousands of records would be slow.

## What I'd build next

- **Matching supplies to requests.** The app lists what is needed and what is available, but someone still has to connect the two by hand, and that is where time is lost.
- **Sharing out supplies before going offline.** Giving each team its own share of the cots would prevent over-promising, which today is only found after sync.
- **Accounts and roles.** Anyone can type any name today, so the history cannot prove who made a change, and nobody can be kept from making one.
- **Detecting duplicate people.** Two volunteers who log the same family create two records, so the need is counted twice and help may be sent twice.
- **Resolving conflicts offline.** Teams without a connection for days cannot settle a disagreement today, even when the people involved are standing together.
