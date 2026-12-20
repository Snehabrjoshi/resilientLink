import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Entity, EntityRecord, Operation } from '../domain/types';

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

interface MetaRow {
  key: 'identity';
  value: Identity;
}

class ResilientLinkDb extends Dexie {
  serverRecords!: Table<ServerRecord, [Entity, string]>;
  ops!: EntityTable<QueuedOperation, 'localSeq'>;
  meta!: EntityTable<MetaRow, 'key'>;

  constructor() {
    super('resilientlink');
    this.version(1).stores({
      serverRecords: '[entity+id], entity',
      ops: '++localSeq, entity',
      meta: 'key',
    });
  }
}

export const db = new ResilientLinkDb();
