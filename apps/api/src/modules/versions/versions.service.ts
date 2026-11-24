import type { VersionDTO, VersionReason } from '@syncspace/shared';
import { prisma, Prisma, type Tx } from '../../lib/prisma.js';
import { toPublicUser } from '../users/dto.js';

export interface CreateVersionInput {
  documentId: string;
  state: Uint8Array;
  title: string;
  reason: VersionReason;
  label?: string | null;
  createdById?: string | null;
  restoredFromId?: string | null;
}

/** Appends an immutable version with the next sequential number (retries on a number race). */
export async function createVersion(input: CreateVersionInput, tx?: Tx) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const db = tx ?? prisma;
    const last = await db.documentVersion.findFirst({
      where: { documentId: input.documentId },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    try {
      return await db.documentVersion.create({
        data: {
          documentId: input.documentId,
          number: (last?.number ?? 0) + 1,
          title: input.title,
          label: input.label ?? null,
          reason: input.reason,
          state: Buffer.from(input.state),
          createdById: input.createdById ?? null,
          restoredFromId: input.restoredFromId ?? null,
        },
      });
    } catch (err) {
      if (!tx && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
      throw err;
    }
  }
  throw new Error('Could not allocate a version number');
}

type VersionRow = Prisma.DocumentVersionGetPayload<{
  include: {
    createdBy: { select: { id: true; name: true; email: true; avatarUrl: true; color: true } };
    restoredFrom: { select: { number: true } };
  };
}>;

export function toVersionDTO(v: VersionRow): VersionDTO {
  return {
    id: v.id,
    number: v.number,
    label: v.label,
    reason: v.reason,
    title: v.title,
    createdAt: v.createdAt.toISOString(),
    createdBy: toPublicUser(v.createdBy),
    restoredFromNumber: v.restoredFrom?.number ?? null,
  };
}
