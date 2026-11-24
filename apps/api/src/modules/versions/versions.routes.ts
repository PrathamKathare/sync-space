import { Router } from 'express';
import * as Y from 'yjs';
import { createVersionSchema } from '@syncspace/shared';
import { audit, recordActivity } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, userId } from '../../middleware/auth.js';
import { body, param } from '../../middleware/validate.js';
import { emitToDoc } from '../../realtime/emitter.js';
import { replaceContent } from '../../realtime/yjs/content.js';
import { collab, SERVER_ORIGIN } from '../../realtime/yjs/manager.js';
import { requireDocRole } from '../documents/access.js';
import { publicUserSelect } from '../users/dto.js';
import { createVersion, toVersionDTO } from './versions.service.js';

export const versionsRouter = Router({ mergeParams: true });
versionsRouter.use(requireAuth);

const include = {
  createdBy: { select: publicUserSelect },
  restoredFrom: { select: { number: true } },
} as const;

versionsRouter.get('/', async (req, res) => {
  const access = await requireDocRole(param(req, 'id'), userId(req), 'VIEWER');
  const versions = await prisma.documentVersion.findMany({
    where: { documentId: access.doc.id },
    orderBy: { number: 'desc' },
    include,
    take: 200,
  });
  res.json({ versions: versions.map(toVersionDTO) });
});

versionsRouter.post('/', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  if (access.doc.type === 'BOARD') throw badRequest('Boards do not have version history');
  const { label } = body(req, createVersionSchema);
  // Snapshot the live state (includes edits not yet flushed to the log).
  const state = await collab.withDoc(access.doc.id, (shared) => Y.encodeStateAsUpdate(shared.doc));
  const v = await createVersion({
    documentId: access.doc.id,
    state,
    title: access.doc.title,
    reason: 'MANUAL',
    label,
    createdById: uid,
  });
  const full = await prisma.documentVersion.findUniqueOrThrow({ where: { id: v.id }, include });
  res.status(201).json({ version: toVersionDTO(full) });
});

versionsRouter.get('/:vid', async (req, res) => {
  const access = await requireDocRole(param(req, 'id'), userId(req), 'VIEWER');
  const v = await prisma.documentVersion.findFirst({
    where: { id: param(req, 'vid'), documentId: access.doc.id },
    include,
  });
  if (!v) throw notFound('Version');
  res.json({ version: { ...toVersionDTO(v), state: Buffer.from(v.state).toString('base64') } });
});

/**
 * Restore never rewrites history: it records the current state (PRE_RESTORE), applies the old
 * content as a new forward change to the live doc, and records a RESTORE version.
 */
versionsRouter.post('/:vid/restore', async (req, res) => {
  const uid = userId(req);
  const access = await requireDocRole(param(req, 'id'), uid, 'EDITOR');
  const docType = access.doc.type;
  if (docType === 'BOARD') throw badRequest('Boards do not have version history');
  const target = await prisma.documentVersion.findFirst({
    where: { id: param(req, 'vid'), documentId: access.doc.id },
  });
  if (!target) throw notFound('Version');

  const restored = await collab.withDoc(access.doc.id, async (shared) => {
    await createVersion({
      documentId: access.doc.id,
      state: Y.encodeStateAsUpdate(shared.doc),
      title: access.doc.title,
      reason: 'PRE_RESTORE',
      label: `Before restoring v${target.number}`,
      createdById: uid,
    });
    const source = new Y.Doc();
    try {
      Y.applyUpdate(source, target.state);
      replaceContent(shared.doc, source, docType, SERVER_ORIGIN);
    } finally {
      source.destroy();
    }
    return createVersion({
      documentId: access.doc.id,
      state: Y.encodeStateAsUpdate(shared.doc),
      title: access.doc.title,
      reason: 'RESTORE',
      label: `Restored v${target.number}`,
      createdById: uid,
      restoredFromId: target.id,
    });
  });
  await audit('document.version_restored', {
    userId: uid,
    req,
    data: { documentId: access.doc.id, version: target.number },
  });
  await recordActivity({
    workspaceId: access.doc.workspaceId,
    actorId: uid,
    type: 'document.restored_version',
    entityType: 'document',
    entityId: access.doc.id,
    data: { title: access.doc.title, version: target.number },
  });
  emitToDoc(access.doc.id, 'version:restored', {
    docId: access.doc.id,
    versionNumber: target.number,
    actorId: uid,
  });
  const full = await prisma.documentVersion.findUniqueOrThrow({ where: { id: restored.id }, include });
  res.json({ version: toVersionDTO(full) });
});
