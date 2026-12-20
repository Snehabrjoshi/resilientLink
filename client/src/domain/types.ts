export const KINDS = ['water', 'food', 'shelter', 'medical', 'transport'] as const;
export const URGENCIES = ['low', 'medium', 'high'] as const;
export const STATUSES = ['open', 'assigned', 'fulfilled', 'cancelled'] as const;

export type Kind = (typeof KINDS)[number];
export type Urgency = (typeof URGENCIES)[number];
export type Status = (typeof STATUSES)[number];

export interface Coords {
  lat: number;
  lng: number;
}

/** Fields a person can edit. Field names match the server's, so payloads need no mapping. */
export interface RequestFields {
  kind: Kind;
  coords: Coords | null;
  location_text: string;
  people_count: number;
  urgency: Urgency;
  status: Status;
  notes: string;
  assigned_to: string | null;
}

export interface SupplyFields {
  name: string;
  /** Cannot change after creation. */
  unit: string;
  /** An absolute count ("there are 15 left"), never a change. */
  quantity_available: number;
  coords: Coords | null;
  location_text: string;
  notes: string;
}

interface RecordMeta {
  id: string;
  /** Set by the server. 0 means this client has never held a server copy. */
  version: number;
  /** Client clock, for display only. Never compare these to decide who wins. */
  updated_at: string;
  deleted: boolean;
}

export type RequestRecord = RequestFields & RecordMeta;
export type SupplyRecord = SupplyFields & RecordMeta;

/** Links each entity name to its types, so shared code can stay type-safe. */
export interface EntityFields {
  request: RequestFields;
  supply: SupplyFields;
}
export interface EntityRecord {
  request: RequestRecord;
  supply: SupplyRecord;
}
export type Entity = keyof EntityFields;

/** One queued change, in the shape the sync server receives. */
export interface Operation {
  op_id: string;
  device_id: string;
  actor: string;
  entity: Entity;
  entity_id: string;
  type: 'create' | 'update' | 'delete';
  /** Changed fields only; all fields for a create; empty for a delete. */
  payload: Partial<RequestFields> | Partial<SupplyFields>;
  base_version: number;
  created_at: string;
}

/** Two values for one field that a person must choose between. Sent by the server. */
export interface Conflict {
  id: string;
  entity: Entity;
  entity_id: string;
  field: string;
  base_value: unknown;
  incoming_value: unknown;
  incoming_op_id: string;
  incoming_actor: string;
  incoming_device_id: string;
  current_op_id: string;
  status: 'open' | 'resolved' | 'superseded_by_delete' | 'superseded_by_edit';
  resolution: 'incoming' | 'current' | 'custom' | null;
  resolved_by: string | null;
  resolved_op_id: string | null;
  created_at: string;
  resolved_at: string | null;
}

/** One row of the server's log, as the audit endpoint returns it. */
export interface AuditOperation {
  op_id: string;
  type: Operation['type'] | 'resolve';
  actor: string;
  device_id: string;
  base_version: number;
  /** The device's own clock. Null for a resolution, which is made online. */
  created_at: string | null;
  received_at: string;
  payload: Record<string, unknown>;
  outcome: 'applied' | 'partial' | 'conflicted' | 'rejected';
  reason: string | null;
  field_changes: Record<string, { from: unknown; to: unknown }>;
  /** Null if the record did not change. */
  result_version: number | null;
  conflict_ids: string[];
  resolves_conflict_id: string | null;
}

/** Everything the server knows about one record, oldest first. */
export interface Audit {
  operations: AuditOperation[];
  conflicts: Conflict[];
}
