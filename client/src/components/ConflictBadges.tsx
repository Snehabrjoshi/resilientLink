import { fieldLabel } from '../domain/format';
import type { Conflict } from '../domain/types';
import { conflictLink } from '../router';

/** One link per open conflict on a record, straight to the screen that resolves it. */
export function ConflictBadges({ conflicts }: { conflicts: Conflict[] }) {
  return conflicts.map((conflict) => (
    <a key={conflict.id} className="conflict" href={conflictLink(conflict.id)}>
      ⚠ Conflict on {fieldLabel(conflict.field)}: review
    </a>
  ));
}
