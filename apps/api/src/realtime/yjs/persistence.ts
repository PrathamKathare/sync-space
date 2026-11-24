import * as Y from 'yjs';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { extractText } from './content.js';

/**
 * Durable Yjs storage in PostgreSQL:
 *   YSnapshot(documentId, state, lastUpdateId)  — compacted state + watermark
 *   YUpdate(id bigserial, documentId, update)    — append-only log of (merged) updates
 *
 * Every instance can append concurrently: Yjs updates are commutative and idempotent, so no
 * ordering or locking is needed for writes. Compaction is computed from DB rows (never from an
 * instance's memory) under a per-document advisory lock, so it is safe with many instances.
 */

export async function loadState(documentId: string): Promise<Uint8Array | null> {
  const snapshot = await prisma.ySnapshot.findUnique({ where: { documentId } });
  const watermark = snapshot?.lastUpdateId ?? 0n;
  const updates = await prisma.yUpdate.findMany({
    where: { documentId, id: { gt: watermark } },
    orderBy: { id: 'asc' },
    select: { update: true },
  });
  const parts: Uint8Array[] = [];
  if (snapshot) parts.push(snapshot.state);
  for (const u of updates) parts.push(u.update);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]! : Y.mergeUpdates(parts);
}

export async function appendUpdate(documentId: string, update: Uint8Array): Promise<void> {
  await prisma.yUpdate.create({ data: { documentId, update: Buffer.from(update) } });
}

/** Returns true if compaction ran (false when another instance holds the lock). */
export async function compact(documentId: string): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${documentId})) AS locked`;
      if (!lock?.locked) return false;
      const snapshot = await tx.ySnapshot.findUnique({ where: { documentId } });
      const watermark = snapshot?.lastUpdateId ?? 0n;
      const updates = await tx.yUpdate.findMany({
        where: { documentId, id: { gt: watermark } },
        orderBy: { id: 'asc' },
        select: { id: true, update: true },
      });
      if (updates.length === 0) return true;
      const doc = new Y.Doc({ gc: true });
      try {
        if (snapshot) Y.applyUpdate(doc, snapshot.state);
        for (const u of updates) Y.applyUpdate(doc, u.update);
        // Re-encoding through a Y.Doc (rather than mergeUpdates) lets GC drop deleted content.
        const state = Y.encodeStateAsUpdate(doc);
        const maxId = updates[updates.length - 1]!.id;
        await tx.ySnapshot.upsert({
          where: { documentId },
          create: { documentId, state: Buffer.from(state), lastUpdateId: maxId },
          update: { state: Buffer.from(state), lastUpdateId: maxId },
        });
        await tx.yUpdate.deleteMany({ where: { documentId, id: { lte: maxId } } });
        return true;
      } finally {
        doc.destroy();
      }
    },
    { timeout: 30_000 },
  );
}

export async function updateSearchText(
  documentId: string,
  doc: Y.Doc,
  type: 'PAGE' | 'WHITEBOARD' | 'BOARD',
) {
  if (type === 'BOARD') return;
  const text = extractText(doc, type).slice(0, 200_000);
  try {
    await prisma.document.updateMany({ where: { id: documentId }, data: { searchText: text } });
  } catch (err) {
    logger.warn({ err, documentId }, 'failed to update search text');
  }
}
