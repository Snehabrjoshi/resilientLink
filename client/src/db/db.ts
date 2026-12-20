import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Conflict, Entity, EntityRecord, Operation } from '../domain/types';

/** The last copy received from the server. Unsynced edits never go in here. */
export interface ServerRecord<E extends Entity = Entity> {
  entity: E;
  id: string;
  record: EntityRecord[E];
}

/** localSeq is assigned by IndexedDB and defines the order operations are sent in. */
export interface QueuedOperation extends Operation {
  localSeq: number;
}

export interface Identity {
  deviceId: string;
  actor: string;
}

/** An operation the server will never accept, kept so the person can be told. */
export interface RejectedOperation {
  op_id: string;
  op: Operation;
  reason: string;
}

/** Where the next pull starts, and when the last one succeeded. Written together. */
export interface SyncState {
  cursor: number;
  lastSyncedAt: string;
}

type MetaRow = { key: 'identity'; value: Identity } | { key: 'sync'; value: SyncState };

class ResilientLinkDb extends Dexie {
  serverRecords!: Table<ServerRecord, [Entity, string]>;
  ops!: EntityTable<QueuedOperation, 'localSeq'>;
  conflicts!: EntityTable<Conflict, 'id'>;
  rejected!: EntityTable<RejectedOperation, 'op_id'>;
  meta!: Table<MetaRow, MetaRow['key']>;

  constructor() {
    // A save is reported only after the browser has asked for it to be flushed to the disk,
    // because power cuts are likely where this is used. By default it can be seconds earlier.
    super('resilientlink', { chromeTransactionDurability: 'strict' });
    this.version(1).stores({
      serverRecords: '[entity+id], entity',
      ops: '++localSeq, entity',
      meta: 'key',
    });
    // Only adds tables, so changes queued by version 1 are kept as they are.
    this.version(2).stores({ conflicts: 'id, status', rejected: 'op_id' });
  }
}

export const db = new ResilientLinkDb();
