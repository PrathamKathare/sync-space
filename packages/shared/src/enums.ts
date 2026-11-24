export const WorkspaceRoles = ['OWNER', 'ADMIN', 'MEMBER', 'GUEST'] as const;
export type WorkspaceRole = (typeof WorkspaceRoles)[number];

export const DocRoles = ['EDITOR', 'COMMENTER', 'VIEWER'] as const;
export type DocRole = (typeof DocRoles)[number];

export const DocumentTypes = ['PAGE', 'WHITEBOARD', 'BOARD'] as const;
export type DocumentType = (typeof DocumentTypes)[number];

export const Visibilities = ['WORKSPACE', 'PRIVATE'] as const;
export type Visibility = (typeof Visibilities)[number];

export const NotificationTypes = ['INVITATION', 'COMMENT', 'REPLY', 'MENTION', 'SHARE', 'ACTIVITY'] as const;
export type NotificationType = (typeof NotificationTypes)[number];

export const VersionReasons = ['MANUAL', 'AUTO', 'PRE_RESTORE', 'RESTORE'] as const;
export type VersionReason = (typeof VersionReasons)[number];

const workspaceRank: Record<WorkspaceRole, number> = { OWNER: 4, ADMIN: 3, MEMBER: 2, GUEST: 1 };
const docRank: Record<DocRole, number> = { EDITOR: 3, COMMENTER: 2, VIEWER: 1 };

/** True when `role` is at least as powerful as `required`. */
export function hasWorkspaceRole(role: WorkspaceRole | null | undefined, required: WorkspaceRole): boolean {
  if (!role) return false;
  return workspaceRank[role] >= workspaceRank[required];
}

export function hasDocRole(role: DocRole | null | undefined, required: DocRole): boolean {
  if (!role) return false;
  return docRank[role] >= docRank[required];
}

export function maxDocRole(a: DocRole | null, b: DocRole | null): DocRole | null {
  if (!a) return b;
  if (!b) return a;
  return docRank[a] >= docRank[b] ? a : b;
}

/** Cursor / avatar colours. Chosen for contrast against white text labels. */
export const USER_COLORS = [
  '#e11d48',
  '#db2777',
  '#9333ea',
  '#4f46e5',
  '#2563eb',
  '#0891b2',
  '#059669',
  '#65a30d',
  '#d97706',
  '#ea580c',
] as const;

export function colorForId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return USER_COLORS[Math.abs(h) % USER_COLORS.length]!;
}
