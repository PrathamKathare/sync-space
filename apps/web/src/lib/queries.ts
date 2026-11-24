'use client';
import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import type {
  ActivityDTO,
  AttachmentDTO,
  BoardDTO,
  CommentDTO,
  CreateDocumentInput,
  DocRole,
  DocumentDTO,
  DocumentPermissionDTO,
  InvitationDTO,
  InvitationPreviewDTO,
  MemberDTO,
  NotificationDTO,
  Paginated,
  PublicUserDTO,
  SearchResultDTO,
  SessionDTO,
  VersionDetailDTO,
  VersionDTO,
  Visibility,
  WorkspaceDTO,
  WorkspaceRole,
} from '@syncspace/shared';
import { api } from './api';

export const qk = {
  workspaces: ['workspaces'] as const,
  workspace: (id: string) => ['workspace', id] as const,
  documents: (wid: string) => ['documents', wid] as const,
  trash: (wid: string) => ['trash', wid] as const,
  document: (id: string) => ['document', id] as const,
  members: (wid: string) => ['members', wid] as const,
  invitations: (wid: string) => ['invitations', wid] as const,
  comments: (docId: string) => ['comments', docId] as const,
  versions: (docId: string) => ['versions', docId] as const,
  version: (docId: string, vid: string) => ['version', docId, vid] as const,
  board: (docId: string) => ['board', docId] as const,
  permissions: (docId: string) => ['permissions', docId] as const,
  notifications: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  activity: (wid: string) => ['activity', wid] as const,
  files: (wid: string, docId?: string) => ['files', wid, docId ?? 'all'] as const,
  sessions: ['sessions'] as const,
  search: (wid: string, q: string) => ['search', wid, q] as const,
};

// ---------- Workspaces ----------
export function useWorkspaces() {
  return useQuery({
    queryKey: qk.workspaces,
    queryFn: () => api<{ workspaces: WorkspaceDTO[] }>('/workspaces').then((r) => r.workspaces),
  });
}

export function useWorkspace(id: string | undefined) {
  return useQuery({
    queryKey: qk.workspace(id ?? ''),
    enabled: Boolean(id),
    queryFn: () => api<{ workspace: WorkspaceDTO }>(`/workspaces/${id}`).then((r) => r.workspace),
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; description?: string; icon?: string }) =>
      api<{ workspace: WorkspaceDTO }>('/workspaces', { body: input }).then((r) => r.workspace),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.workspaces }),
  });
}

export function useUpdateWorkspace(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name?: string; description?: string; icon?: string }) =>
      api<{ workspace: WorkspaceDTO }>(`/workspaces/${id}`, { method: 'PATCH', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.workspace(id) });
      void qc.invalidateQueries({ queryKey: qk.workspaces });
    },
  });
}

export function useMembers(wid: string) {
  return useQuery({
    queryKey: qk.members(wid),
    queryFn: () => api<{ members: MemberDTO[] }>(`/workspaces/${wid}/members`).then((r) => r.members),
  });
}

export function useInvitations(wid: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.invitations(wid),
    enabled,
    queryFn: () =>
      api<{ invitations: InvitationDTO[] }>(`/workspaces/${wid}/invitations`).then((r) => r.invitations),
  });
}

export function useInvitationPreview(token: string) {
  return useQuery({
    queryKey: ['invitation', token],
    queryFn: () =>
      api<{ invitation: InvitationPreviewDTO }>(`/invitations/${token}`).then((r) => r.invitation),
    retry: false,
  });
}

// ---------- Documents ----------
export function useDocuments(wid: string) {
  return useQuery({
    queryKey: qk.documents(wid),
    queryFn: () => api<{ documents: DocumentDTO[] }>(`/workspaces/${wid}/documents`).then((r) => r.documents),
  });
}

export function useTrash(wid: string) {
  return useQuery({
    queryKey: qk.trash(wid),
    queryFn: () =>
      api<{ documents: DocumentDTO[] }>(`/workspaces/${wid}/documents?trash=1`).then((r) => r.documents),
  });
}

export function useDocument(id: string) {
  return useQuery({
    queryKey: qk.document(id),
    queryFn: () =>
      api<{ document: DocumentDTO & { createdBy: PublicUserDTO | null } }>(`/documents/${id}`).then(
        (r) => r.document,
      ),
    retry: (count, err) => ![403, 404].includes((err as { status?: number }).status ?? 0) && count < 2,
  });
}

export function useCreateDocument(wid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<CreateDocumentInput>) =>
      api<{ document: DocumentDTO }>(`/workspaces/${wid}/documents`, { body: input }).then((r) => r.document),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.documents(wid) }),
  });
}

export function useUpdateDocument(id: string, wid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { title?: string; icon?: string | null; visibility?: Visibility }) =>
      api<{ document: DocumentDTO }>(`/documents/${id}`, { method: 'PATCH', body: input }).then(
        (r) => r.document,
      ),
    onMutate: async (input) => {
      // Optimistic sidebar update so renames feel instant.
      qc.setQueryData<DocumentDTO[]>(qk.documents(wid), (list) =>
        list?.map((d) => (d.id === id ? { ...d, ...input } : d)),
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.document(id) });
      void qc.invalidateQueries({ queryKey: qk.documents(wid) });
    },
  });
}

export function useMoveDocument(wid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      parentId,
      beforeId,
    }: {
      id: string;
      parentId: string | null;
      beforeId?: string | null;
    }) => api(`/documents/${id}/move`, { body: { parentId, beforeId } }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.documents(wid) }),
  });
}

export function useTrashDocument(wid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.documents(wid) });
      void qc.invalidateQueries({ queryKey: qk.trash(wid) });
    },
  });
}

export function usePermissions(docId: string, enabled = true) {
  return useQuery({
    queryKey: qk.permissions(docId),
    enabled,
    queryFn: () =>
      api<{ permissions: DocumentPermissionDTO[]; visibility: Visibility }>(
        `/documents/${docId}/permissions`,
      ),
  });
}

export function useSearch(wid: string, q: string) {
  return useQuery({
    queryKey: qk.search(wid, q),
    enabled: q.trim().length > 0,
    queryFn: ({ signal }) =>
      api<{ results: SearchResultDTO[] }>(`/workspaces/${wid}/search?q=${encodeURIComponent(q)}`, {
        signal,
      }).then((r) => r.results),
    staleTime: 10_000,
  });
}

// ---------- Comments / versions ----------
export function useComments(docId: string) {
  return useQuery({
    queryKey: qk.comments(docId),
    queryFn: () => api<{ comments: CommentDTO[] }>(`/documents/${docId}/comments`).then((r) => r.comments),
  });
}

export function useVersions(docId: string, enabled = true) {
  return useQuery({
    queryKey: qk.versions(docId),
    enabled,
    queryFn: () => api<{ versions: VersionDTO[] }>(`/documents/${docId}/versions`).then((r) => r.versions),
  });
}

export function useVersion(docId: string, vid: string | null) {
  return useQuery({
    queryKey: qk.version(docId, vid ?? ''),
    enabled: Boolean(vid),
    queryFn: () =>
      api<{ version: VersionDetailDTO }>(`/documents/${docId}/versions/${vid}`).then((r) => r.version),
    staleTime: Infinity, // versions are immutable
  });
}

// ---------- Boards ----------
export function useBoard(docId: string) {
  return useQuery({
    queryKey: qk.board(docId),
    queryFn: () => api<{ board: BoardDTO; role: DocRole }>(`/documents/${docId}/board`),
  });
}

// ---------- Notifications ----------
export function useNotifications() {
  return useInfiniteQuery({
    queryKey: qk.notifications,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api<Paginated<NotificationDTO>>(`/notifications?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useUnreadCount() {
  return useQuery({
    queryKey: qk.unread,
    queryFn: () => api<{ count: number }>('/notifications/unread-count').then((r) => r.count),
  });
}

// ---------- Activity / files / sessions ----------
export function useActivity(wid: string) {
  return useInfiniteQuery({
    queryKey: qk.activity(wid),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api<Paginated<ActivityDTO>>(
        `/workspaces/${wid}/activity?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useFiles(wid: string, docId?: string) {
  return useQuery({
    queryKey: qk.files(wid, docId),
    queryFn: () =>
      api<{ files: AttachmentDTO[] }>(`/workspaces/${wid}/files${docId ? `?documentId=${docId}` : ''}`).then(
        (r) => r.files,
      ),
  });
}

export async function uploadFile(wid: string, file: File, documentId?: string): Promise<AttachmentDTO> {
  const fd = new FormData();
  fd.append('file', file);
  if (documentId) fd.append('documentId', documentId);
  return api<{ file: AttachmentDTO }>(`/workspaces/${wid}/files`, { method: 'POST', formData: fd }).then(
    (r) => r.file,
  );
}

export function useSessions() {
  return useQuery({
    queryKey: qk.sessions,
    queryFn: () => api<{ sessions: SessionDTO[] }>('/auth/sessions').then((r) => r.sessions),
  });
}

export type { WorkspaceRole };
