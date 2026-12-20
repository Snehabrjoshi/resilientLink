import { db, type Identity } from './db';

/** Null until the user has given a name. */
export async function getIdentity(): Promise<Identity | null> {
  const row = await db.meta.get('identity');
  return row?.key === 'identity' ? row.value : null;
}

/** The transaction makes sure two tabs opened at once still share one device id. */
export async function saveName(actor: string): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const deviceId = (await getIdentity())?.deviceId ?? crypto.randomUUID();
    await db.meta.put({ key: 'identity', value: { deviceId, actor } });
  });
}
