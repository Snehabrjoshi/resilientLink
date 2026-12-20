# Decisions

Built from section 13 of [SPEC.md](SPEC.md). Each entry gives the decision, the reason, the real alternative, and when that alternative would be better. File references are added as the code appears.

## 1. Client-generated uuids and op_id
- **Decision:** The client generates record ids and a unique `op_id` for every operation.
- **Reason:** An offline volunteer needs an id immediately. When a response is lost, the client resends the same `op_id` and the server returns the stored result.
- **Alternative:** Server ids with temporary local ids, which need remapping.
- **Better when:** Clients are nearly always online, or ids must be short and sequential.
- **Detail:** A form closes only once the queued operation is committed in IndexedDB, not when the write is requested. Until then Escape and Cancel do nothing, because the form is where a failed save is reported. See `submit` in [RecordForm.tsx](client/src/components/RecordForm.tsx) and [saving.spec.ts](client/e2e/saving.spec.ts).
- **Code:** `enqueue` and `createRecord` in [records.ts](client/src/db/records.ts); `stored_result` and `process` in [engine.py](server/app/sync/engine.py)

## 2. Operation log, not full-state sync
- **Decision:** Clients send operations containing only the changed fields.
- **Reason:** Operations carry intent: which fields changed, and from which version. Full state cannot tell "unchanged" from "set to the same value", and would overwrite fields the user never touched.
- **Alternative:** State sync with a three-way merge.
- **Better when:** History does not matter and simplicity does.
- **Code:** `changedFields` and `viewRecord` in [view.ts](client/src/domain/view.ts); `Operation` in [models.py](server/app/models.py)
- **Detail:** The log has a `seq` column that the spec does not list. Versions cannot order the log, because an operation that changed nothing has no version.

## 3. Versions, not timestamps
- **Decision:** The server assigns each record an integer version. Client timestamps are display only.
- **Reason:** Phone clocks drift and reset. A version shows exactly what the client had seen.
- **Alternative:** Hybrid logical clocks or version vectors.
- **Better when:** There is no central server.
- **Detail:** `base_version` must never claim the person saw a value they did not. It is fixed when the form opens, so a sync that finishes meanwhile cannot change it. While a record has pending operations, it is the `base_version` of the oldest one, because a pending edit can hide a newer server value. Example: the screen shows your pending 35, a pull brings in 10 underneath, and you edit to 34. Using the pulled version would silently overwrite the 10.
- **Trade-off:** This can flag an edit to an unrelated field whose newer value the person had already seen. An extra conflict is safer than a silent overwrite.
- **Code:** `viewRecord` in [view.ts](client/src/domain/view.ts), `updateRecord` in [records.ts](client/src/db/records.ts); `foreign_fields` in [engine.py](server/app/sync/engine.py)

## 4. Field-level conflict detection
- **Decision:** Only overlapping edits to the same field can conflict. Overlap is derived from the log.
- **Reason:** A record-level check alone would flag edits to unrelated fields.
- **Alternative:** A stored version per field.
- **Better when:** Conflict checks must be fast enough to justify a larger schema.
- **Code:** `operations_after`, `foreign_fields` and `update` in [engine.py](server/app/sync/engine.py)

## 5. Which fields merge or flag
- **Decision:** Free text is last to sync wins; status may only move forward; every other field is flagged. See section 6 of the spec.
- **Reason:** The test is whether a silent wrong value could send people or supplies to the wrong place.
- **Alternative:** One rule for every field.
- **Better when:** All fields carry the same risk.
- **Code:** `decide_field`, `decide_delete` and `decide_edit_of_deleted` in [rules.py](server/app/sync/rules.py)

## 6. Absolute quantities, not deltas
- **Decision:** `quantity_available` is a count, and overlapping counts always conflict.
- **Reason:** A physical count is an observation. Deltas add up correctly but can go negative, and cannot express a recount.
- **Alternative:** A ledger of deltas.
- **Better when:** Every withdrawal is recorded at the source.
- **Code:** the first check in `decide_field` in [rules.py](server/app/sync/rules.py)

## 7. No CRDT library
- **Decision:** The sync protocol is written by hand.
- **Reason:** CRDTs guarantee convergence, not a correct real-world answer. Some, including Automerge, do expose conflicting values, so the reason is not that they always hide them. This project needs different policies per field, a durable human review step and a central audit log, and building the sync is its purpose.
- **Alternative:** A CRDT library such as Automerge.
- **Better when:** People edit text together or sync peer to peer.

## 8. No WebSockets
- **Decision:** Clients pull on a timer and on events.
- **Reason:** The network is assumed to be unreliable, so push cannot replace catch-up sync.
- **Alternative:** Server push over WebSockets, in addition to catch-up sync.
- **Better when:** Clients are mostly online and need live updates.
- **Code:** `startSyncing` in [loop.ts](client/src/sync/loop.ts), `backoffMs` in [backoff.ts](client/src/sync/backoff.ts)

## 9. Offline for a week with 500 ops
- **Decision:** The queue goes as five ordered batches of 100, and the log is never compacted.
- **Reason:** Finished batches stay finished if the connection drops. Unrelated edits land, overlapping ones follow the rules, and repeated conflicts on a field collapse into one.
- **Alternative:** Compact the log and make clients that are too old resync fully.
- **Better when:** Log size matters more than long offline periods.
- **Code:** `syncAll` in [exchange.ts](client/src/sync/exchange.ts), `open_conflict` in [engine.py](server/app/sync/engine.py)

## 10. Soft deletes
- **Decision:** Deleting sets a flag and keeps the row.
- **Reason:** An offline client must learn that a record was deleted, and may hold edits to it.
- **Alternative:** Tombstones with expiry, which force clients offline too long to resync fully.
- **Better when:** Deleted data must eventually be removed.
- **Code:** `delete` and `mark_deleted` in [engine.py](server/app/sync/engine.py)

## 11. Transactional batches with per-op rejection
- **Decision:** An unexpected failure rolls back the whole batch. An invalid op is rejected on its own.
- **Reason:** A rolled-back batch is safe to retry, and an invalid op cannot block the queue.
- **Alternative:** One transaction per op.
- **Better when:** Batches are large enough that repeating one is expensive.
- **Code:** `process`, `log_rejected` and `log_malformed` in [engine.py](server/app/sync/engine.py); the transaction is opened in [routes.py](server/app/api/routes.py)
- **Detail:** Rejected input is stored as JSON text. It can contain characters that Postgres refuses, and that error would roll back the batch on every retry.

## 12. One advisory lock
- **Decision:** Every sync and resolution takes the same Postgres advisory lock.
- **Reason:** It gives correct version checks and an ordered cursor with little code. The cost is that syncs run one at a time.
- **Alternative:** Row locks plus a commit-safe cursor.
- **Better when:** Many clients sync at once.
- **Code:** `take_lock` in [engine.py](server/app/sync/engine.py). `test_09b` in [test_sync.py](server/tests/integration/test_sync.py) shows a change being missed without it.

## 13. What breaks at scale
- **Decision:** Accept limits that a prototype will not reach.
- **Reason:** At 500 concurrent clients the global lock becomes the bottleneck. At 10,000 records the first pull and the unpaginated lists slow down. These are predictions, not measurements.
- **Alternative:** Row locks, then partitioning by region or incident; snapshots, indexed queries and list virtualization.
- **Better when:** Measurements show either limit is close.

## 14. Online-only resolution
- **Decision:** Resolving a conflict needs a connection and an empty local queue.
- **Reason:** It prevents conflicts about conflicts.
- **Alternative:** Queue resolutions offline like any other operation.
- **Better when:** Field teams without any connection must settle disputes themselves.
- **Code:** `resolve` in [resolution.py](server/app/sync/resolution.py); `blocked` in [ConflictScreen.tsx](client/src/features/conflicts/ConflictScreen.tsx) enforces the connection and the empty queue

## 15. No authentication
- **Decision:** Names are unverified labels.
- **Reason:** Acceptable only for a local prototype. The audit log shows claimed authors, not proven ones.
- **Alternative:** Accounts, with the server recording the signed-in user.
- **Better when:** Anyone other than a local demo user has access.

## 16. Resolving checks the incoming op as well as the version
- **Decision:** `/resolve` takes `expected_incoming_op_id` and returns 409 if the conflict's `incoming_op_id` has changed, for every choice.
- **Reason:** A repeated conflict replaces the incoming value without changing the record's version. With `expected_version` alone, someone shown 5 could click "Keep Sam's value" and write a 3 they never saw. Keeping the current value is checked too, because it dismisses a value the person has not seen.
- **Alternative:** A version number on each conflict row.
- **Better when:** Conflicts gain other fields that can change while open.
- **Code:** `resolve` in [resolution.py](server/app/sync/resolution.py)

## 17. A device's later edit closes its own conflict
- **Decision:** If a later update from the same device to the same field is applied or agrees with the current value, its open conflict becomes `superseded_by_edit`.
- **Reason:** The author has moved on, so offering the old value could restore something nobody still claims. An overlapping stale quantity always conflicts, so only an edit made after seeing the server's value can close a quantity conflict. `deleted` conflicts are excluded because restoring or removing a whole record needs a human.
- **Alternative:** Leave every conflict open for a human.
- **Better when:** Every disagreement must be signed off.
- **Code:** `close_conflicts`, called from `update`, in [engine.py](server/app/sync/engine.py)

## 18. "Online" means the last sync succeeded
- **Decision:** The status bar says Online only after a successful sync. The browser's own flag only explains why there has been no success.
- **Reason:** `navigator.onLine` stays true when the server is stopped, and is false when the Wi-Fi is off but a server on the same computer works.
- **Alternative:** A separate health check.
- **Better when:** Syncs are rare, so the last result is often out of date. Here one runs at least every 15 seconds, except while waiting after a failure.
- **Code:** `connectionLabel` in [useSyncStatus.ts](client/src/components/useSyncStatus.ts), `SyncLoop` in [loop.ts](client/src/sync/loop.ts)

## 19. The partition suite checks what was on screen, not base_version
- **Decision:** Each simulated client records which server version its on-screen quantity came from. The "No blind quantity overwrite" check uses only that record.
- **Reason:** The server has to trust `base_version`. A client bug that sends one too new looks like an informed edit, so a check based on `base_version` would pass.
- **Alternative:** Check `base_version` alone, which tests the server but assumes the client is correct.
- **Better when:** Never for this claim, because the claim is about what a person saw.
- **Code:** `look` in [client.py](server/tests/partition/client.py), `check_log` in [invariants.py](server/tests/partition/invariants.py), and the last test in [test_mutations.py](server/tests/partition/test_mutations.py)

## 20. The conflict screen freezes what it shows
- **Decision:** An open conflict screen keeps the values it opened with. If a sync changes them, the buttons are disabled until the person asks for the latest values.
- **Reason:** Entry 16 makes the server refuse a choice about values that were not on screen. If the screen updated itself, a 5 could become a 3 just before a click, and the request would correctly describe a choice nobody made.
- **Alternative:** Update the screen live.
- **Better when:** The values are only being watched, not decided on. The history screen does update live.
- **Code:** `ConflictScreen` in [ConflictScreen.tsx](client/src/features/conflicts/ConflictScreen.tsx), `useResolve` in [useResolve.ts](client/src/features/conflicts/useResolve.ts), and the first test in [conflicts.spec.ts](client/e2e/conflicts.spec.ts)

## 21. The log says who wrote each value
- **Decision:** The conflict screen and the history are worked out from `GET /audit`, by pure functions in the client.
- **Reason:** The log already holds every author and value. A conflict row names the writer from when the conflict began, and the field can change again while it is open.
- **Alternative:** Store the authors on each conflict row and send them through the feed.
- **Better when:** Conflicts must be explained in full while offline. Here resolving needs a connection anyway.
- **Code:** `explainConflict` and `describeEnding` in [history.ts](client/src/domain/history.ts), `useAudit` in [useAudit.ts](client/src/components/useAudit.ts)

## 22. Typed coordinates first, and a map on top
- **Decision:** The map fills in the same two inputs a person can type in. Pins are drawn from local data, and map pictures are never downloaded in advance.
- **Reason:** Map pictures need a connection, and OpenStreetMap does not allow bulk downloads. Typing coordinates and seeing pins must not depend on them.
- **Alternative:** Bundle an offline map of one region.
- **Better when:** The area is known in advance and a tile source allows it.
- **Detail:** Pins work with only a keyboard. Leaflet opens a pin with Enter, but leaves focus behind and closes a popup with Escape only if the map itself has focus. So focus moves into the popup when it opens and back to the pin when it closes, and a sync changes only the pins that differ, so it cannot close a popup someone is reading. Choosing a place on the map needs a pointer; typing the coordinates does not.
- **Code:** `CoordsFields` in [fields.tsx](client/src/components/fields.tsx), [PinMap.tsx](client/src/features/map/PinMap.tsx)

## 23. Strict durability for every local write
- **Decision:** Dexie opens the database with `chromeTransactionDurability: 'strict'`.
- **Reason:** The form closing tells the person their change is safe, and an unsynced change exists nowhere else. Since version 121, Chrome reports a write as complete [once the system has it in memory](https://developer.chrome.com/blog/indexeddb-durability-mode-now-defaults-to-relaxed), which is typically flushed every few seconds. Strict asks for the flush first. Power cuts are likely in a disaster.
- **Trade-off:** Each write is slower and uses more battery and disk. In 200 small writes on the development Mac, the median went from 0.1 ms to 0.4 ms. Cheap phones may be much slower, and were not measured. It applies to every write, including data from the server that could be downloaded again, because Dexie sets it per database.
- **Limit:** It narrows the window but does not close it. A disk can hold data in its own cache, and on a Mac [Chromium](https://chromium.googlesource.com/chromium/src/+/main/base/files/file_posix.cc) does not wait for that to be emptied. Nothing protects what is still being typed.
- **Alternative:** The default, relaxed durability.
- **Better when:** The data can be downloaded again, or writes are frequent enough for the flushes to be felt.
- **Code:** the constructor in [db.ts](client/src/db/db.ts), and the last test in [saving.spec.ts](client/e2e/saving.spec.ts)
