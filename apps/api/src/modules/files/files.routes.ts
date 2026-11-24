import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import type { AttachmentDTO } from '@syncspace/shared';
import { env } from '../../config/env.js';
import { audit, recordActivity } from '../../lib/audit.js';
import { badRequest, forbidden, notFound, unsupported } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma, type Prisma } from '../../lib/prisma.js';
import {
  ALLOWED_MIME_TYPES,
  contentMatchesType,
  INLINE_MIME_TYPES,
  sanitizeFilename,
  storage,
} from '../../lib/storage.js';
import { requireAuth, requireAuthOrCookie, userId } from '../../middleware/auth.js';
import { uploadLimiter } from '../../middleware/rateLimit.js';
import { isUuid, param } from '../../middleware/validate.js';
import { getDocAccess, requireDocRole } from '../documents/access.js';
import { publicUserSelect, toPublicUser } from '../users/dto.js';
import { requireMember } from '../workspaces/access.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_BYTES, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype))
      return cb(unsupported(`File type ${file.mimetype} is not allowed`));
    cb(null, true);
  },
});

const include = { uploader: { select: publicUserSelect } } as const;
type Row = Prisma.AttachmentGetPayload<{ include: typeof include }>;

function toDTO(a: Row): AttachmentDTO {
  return {
    id: a.id,
    workspaceId: a.workspaceId,
    documentId: a.documentId,
    filename: a.filename,
    mimeType: a.mimeType,
    size: a.size,
    url: `/api/files/${a.id}/content`,
    createdAt: a.createdAt.toISOString(),
    uploader: toPublicUser(a.uploader),
  };
}

/** Mounted at /workspaces/:wid/files */
export const workspaceFilesRouter = Router({ mergeParams: true });

workspaceFilesRouter.get('/', requireAuth, async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  const role = await requireMember(wid, uid);
  const documentId = isUuid(req.query.documentId) ? req.query.documentId : undefined;
  const rows = await prisma.attachment.findMany({
    where: { workspaceId: wid, deletedAt: null, ...(documentId ? { documentId } : {}) },
    include,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  // Guests only see files attached to documents they can access.
  let visible = rows;
  if (role === 'GUEST') {
    const checks = await Promise.all(
      rows.map(async (r) =>
        r.documentId ? Boolean(await getDocAccess(r.documentId, uid)) : r.uploaderId === uid,
      ),
    );
    visible = rows.filter((_r, i) => checks[i]);
  }
  res.json({ files: visible.map(toDTO) });
});

workspaceFilesRouter.post('/', requireAuth, uploadLimiter, upload.single('file'), async (req, res) => {
  const wid = param(req, 'wid');
  const uid = userId(req);
  const role = await requireMember(wid, uid);
  const file = req.file;
  if (!file) throw badRequest('No file uploaded (field name must be "file")');
  const documentId = isUuid(req.body?.documentId) ? (req.body.documentId as string) : null;
  if (documentId) {
    const access = await requireDocRole(documentId, uid, 'EDITOR');
    if (access.doc.workspaceId !== wid) throw notFound('Document');
  } else if (role === 'GUEST') {
    throw forbidden('Guests can only upload into shared documents');
  }
  // Declared MIME type must match the actual bytes (defeats renamed executables / polyglots).
  if (!contentMatchesType(file.mimetype, file.buffer))
    throw unsupported('File content does not match its type');

  const filename = sanitizeFilename(file.originalname);
  const storageKey = `${wid}/${randomUUID()}`;
  await storage.put(storageKey, file.buffer, file.mimetype);
  try {
    const row = await prisma.attachment.create({
      data: {
        workspaceId: wid,
        documentId,
        uploaderId: uid,
        filename,
        mimeType: file.mimetype,
        size: file.size,
        storageKey,
      },
      include,
    });
    await recordActivity({
      workspaceId: wid,
      actorId: uid,
      type: 'file.uploaded',
      entityType: 'file',
      entityId: row.id,
      data: { filename },
    });
    res.status(201).json({ file: toDTO(row) });
  } catch (err) {
    await storage.delete(storageKey).catch(() => undefined);
    throw err;
  }
});

/** Mounted at /files */
export const filesRouter = Router();

async function loadAttachment(id: string, uid: string) {
  const a = await prisma.attachment.findFirst({ where: { id, deletedAt: null }, include });
  if (!a) throw notFound('File');
  const role = await requireMember(a.workspaceId, uid).catch(() => null);
  if (!role) throw notFound('File');
  if (a.documentId) {
    const access = await getDocAccess(a.documentId, uid);
    if (!access) throw notFound('File');
    return { attachment: a, role, docRole: access.role };
  }
  if (role === 'GUEST' && a.uploaderId !== uid) throw notFound('File');
  return { attachment: a, role, docRole: null };
}

filesRouter.get('/:fid/content', requireAuthOrCookie, async (req, res) => {
  const { attachment } = await loadAttachment(param(req, 'fid'), userId(req));
  const inline = INLINE_MIME_TYPES.has(attachment.mimeType) && req.query.download !== '1';
  res.setHeader('Content-Type', attachment.mimeType);
  res.setHeader('Content-Length', String(attachment.size));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  );
  res.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
  );
  const stream = await storage.get(attachment.storageKey);
  stream.on('error', (err) => {
    logger.error({ err, id: attachment.id }, 'file stream failed');
    res.destroy(err);
  });
  stream.pipe(res);
});

filesRouter.delete('/:fid', requireAuth, async (req, res) => {
  const uid = userId(req);
  const { attachment, role, docRole } = await loadAttachment(param(req, 'fid'), uid);
  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  if (attachment.uploaderId !== uid && !isAdmin && docRole !== 'EDITOR') throw forbidden();
  await prisma.attachment.update({ where: { id: attachment.id }, data: { deletedAt: new Date() } });
  await storage
    .delete(attachment.storageKey)
    .catch((err: unknown) => logger.warn({ err }, 'storage delete failed'));
  await audit('file.deleted', {
    userId: uid,
    req,
    data: { fileId: attachment.id, filename: attachment.filename },
  });
  res.status(204).end();
});
