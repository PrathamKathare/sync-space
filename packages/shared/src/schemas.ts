import { z } from 'zod';
import { DocRoles, DocumentTypes, Visibilities, WorkspaceRoles } from './enums.js';

const id = z.uuid();
const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

// ---------- Auth ----------
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[a-zA-Z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email').max(254));

export const registerSchema = z.object({
  name: trimmed(1, 80),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z.object({
  name: trimmed(1, 80).optional(),
  avatarUrl: z.url().max(2048).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: passwordSchema,
});

// ---------- Workspaces ----------
export const createWorkspaceSchema = z.object({
  name: trimmed(1, 80),
  description: z.string().trim().max(500).optional(),
  icon: z.string().max(16).optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = createWorkspaceSchema.partial();
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const updateMemberSchema = z.object({
  role: z.enum(WorkspaceRoles).exclude(['OWNER']),
});

export const transferOwnershipSchema = z.object({ userId: id });

export const createInvitationSchema = z.object({
  email: emailSchema,
  role: z.enum(WorkspaceRoles).exclude(['OWNER']).default('MEMBER'),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

// ---------- Documents ----------
export const createDocumentSchema = z.object({
  title: z.string().trim().max(200).default('Untitled'),
  type: z.enum(DocumentTypes).default('PAGE'),
  parentId: id.nullable().optional(),
  icon: z.string().max(16).nullable().optional(),
  visibility: z.enum(Visibilities).default('WORKSPACE'),
});
export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;

export const updateDocumentSchema = z.object({
  title: z.string().trim().max(200).optional(),
  icon: z.string().max(16).nullable().optional(),
  visibility: z.enum(Visibilities).optional(),
});
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

export const moveDocumentSchema = z.object({
  parentId: id.nullable(),
  /** Insert before this sibling; null/undefined = append at end. */
  beforeId: id.nullable().optional(),
});
export type MoveDocumentInput = z.infer<typeof moveDocumentSchema>;

export const shareDocumentSchema = z.object({
  email: emailSchema,
  role: z.enum(DocRoles),
});
export type ShareDocumentInput = z.infer<typeof shareDocumentSchema>;

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// ---------- Versions ----------
export const createVersionSchema = z.object({
  label: z.string().trim().max(120).optional(),
});

// ---------- Comments ----------
export const createCommentSchema = z.object({
  body: trimmed(1, 5000),
  parentId: id.optional(),
  anchorText: z.string().max(1000).optional(),
  mentionIds: z.array(id).max(20).default([]),
});
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

export const updateCommentSchema = z.object({
  body: trimmed(1, 5000),
});

// ---------- Boards ----------
export const createColumnSchema = z.object({ title: trimmed(1, 80) });
export const updateColumnSchema = z.object({
  title: trimmed(1, 80).optional(),
  beforeId: id.nullable().optional(),
});

export const createCardSchema = z.object({
  columnId: id,
  title: trimmed(1, 200),
  description: z.string().max(5000).optional(),
});
export const updateCardSchema = z.object({
  title: trimmed(1, 200).optional(),
  description: z.string().max(5000).nullable().optional(),
  assigneeId: id.nullable().optional(),
  dueDate: z.iso.datetime().nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  /** Move: target column and the card to insert before (null = end). */
  columnId: id.optional(),
  beforeId: id.nullable().optional(),
});
export type UpdateCardInput = z.infer<typeof updateCardSchema>;

// ---------- Pagination ----------
export const cursorQuerySchema = z.object({
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

// ---------- Socket payloads ----------
export const docIdPayload = z.object({ docId: id });
export const workspaceIdPayload = z.object({ workspaceId: id });
