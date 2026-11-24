import type {
  DocRole,
  DocumentType,
  NotificationType,
  VersionReason,
  Visibility,
  WorkspaceRole,
} from './enums.js';

/** Response DTOs. Dates are ISO strings on the wire. */
export interface UserDTO {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  hasPassword?: boolean;
  createdAt?: string;
}

export interface PublicUserDTO {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  color: string;
}

export interface AuthResponse {
  accessToken: string;
  user: UserDTO;
}

export interface WorkspaceDTO {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  role: WorkspaceRole;
  memberCount?: number;
  createdAt: string;
}

export interface MemberDTO {
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
  user: PublicUserDTO & { lastSeenAt: string | null };
}

export interface InvitationDTO {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  createdAt: string;
  invitedBy: PublicUserDTO | null;
  /** Only present right after creation, so the inviter can copy the link. */
  inviteUrl?: string;
}

export interface InvitationPreviewDTO {
  workspaceName: string;
  invitedBy: string | null;
  email: string;
  role: WorkspaceRole;
  expired: boolean;
  accepted: boolean;
}

export interface DocumentDTO {
  id: string;
  workspaceId: string;
  parentId: string | null;
  type: DocumentType;
  title: string;
  icon: string | null;
  position: number;
  visibility: Visibility;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Effective role of the requesting user. */
  role: DocRole;
}

export interface DocumentPermissionDTO {
  userId: string;
  role: DocRole;
  user: PublicUserDTO;
}

export interface SearchResultDTO {
  id: string;
  title: string;
  type: DocumentType;
  icon: string | null;
  snippet: string | null;
  updatedAt: string;
}

export interface VersionDTO {
  id: string;
  number: number;
  label: string | null;
  reason: VersionReason;
  title: string;
  createdAt: string;
  createdBy: PublicUserDTO | null;
  restoredFromNumber: number | null;
}

export interface VersionDetailDTO extends VersionDTO {
  /** Base64 Yjs state (encodeStateAsUpdate) — render read-only on the client. */
  state: string;
}

export interface CommentDTO {
  id: string;
  documentId: string;
  parentId: string | null;
  body: string;
  anchorText: string | null;
  mentionIds: string[];
  author: PublicUserDTO | null;
  resolvedAt: string | null;
  resolvedBy: PublicUserDTO | null;
  createdAt: string;
  updatedAt: string;
  replies?: CommentDTO[];
}

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
  actor: PublicUserDTO | null;
}

export interface BoardCardDTO {
  id: string;
  columnId: string;
  title: string;
  description: string | null;
  position: number;
  assigneeId: string | null;
  dueDate: string | null;
  labels: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BoardColumnDTO {
  id: string;
  title: string;
  position: number;
  cards: BoardCardDTO[];
}

export interface BoardDTO {
  documentId: string;
  columns: BoardColumnDTO[];
}

export interface AttachmentDTO {
  id: string;
  workspaceId: string;
  documentId: string | null;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  createdAt: string;
  uploader: PublicUserDTO | null;
}

export interface ActivityDTO {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  data: Record<string, unknown>;
  createdAt: string;
  actor: PublicUserDTO | null;
}

export interface SessionDTO {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
