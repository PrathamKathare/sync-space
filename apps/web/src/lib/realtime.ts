'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usePresence } from './presence-store';
import { qk } from './queries';
import { getSocket } from './socket';

/** Joins the workspace room and maps server events onto TanStack Query cache invalidation. */
export function useWorkspaceRealtime(workspaceId: string): void {
  const qc = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    const socket = getSocket();
    const join = () => socket.emit('workspace:join', { workspaceId }, () => undefined);
    if (socket.connected) join();
    socket.on('connect', join);

    const onTree = (e: { workspaceId: string; documentId: string; action: string }) => {
      if (e.workspaceId !== workspaceId) return;
      void qc.invalidateQueries({ queryKey: qk.documents(workspaceId) });
      void qc.invalidateQueries({ queryKey: qk.trash(workspaceId) });
      void qc.invalidateQueries({ queryKey: qk.activity(workspaceId) });
      if (e.action !== 'created') void qc.invalidateQueries({ queryKey: qk.document(e.documentId) });
    };
    const onWorkspace = (e: { workspaceId: string; action: string }) => {
      if (e.workspaceId !== workspaceId) {
        void qc.invalidateQueries({ queryKey: qk.workspaces });
        return;
      }
      if (e.action === 'removed' || e.action === 'deleted') {
        toast.error(
          e.action === 'deleted' ? 'This workspace was deleted' : 'You were removed from this workspace',
        );
        void qc.invalidateQueries({ queryKey: qk.workspaces });
        router.replace('/w');
        return;
      }
      void qc.invalidateQueries({ queryKey: qk.workspace(workspaceId) });
      void qc.invalidateQueries({ queryKey: qk.members(workspaceId) });
      void qc.invalidateQueries({ queryKey: qk.workspaces });
      if (e.action === 'shared' || e.action === 'role')
        void qc.invalidateQueries({ queryKey: qk.documents(workspaceId) });
    };
    const onPresence = (p: { workspaceId: string; users: import('@syncspace/shared').PresenceUser[] }) =>
      usePresence.getState().setWorkspace(p.workspaceId, p.users);

    socket.on('tree:changed', onTree);
    socket.on('workspace:changed', onWorkspace);
    socket.on('presence:workspace', onPresence);
    return () => {
      socket.off('connect', join);
      socket.off('tree:changed', onTree);
      socket.off('workspace:changed', onWorkspace);
      socket.off('presence:workspace', onPresence);
      if (socket.connected) socket.emit('workspace:leave', { workspaceId });
    };
  }, [workspaceId, qc, router]);
}

/** App-wide events: notifications. */
export function useGlobalRealtime(): void {
  const qc = useQueryClient();
  const router = useRouter();
  useEffect(() => {
    const socket = getSocket();
    const onNotification = (n: import('@syncspace/shared').NotificationDTO) => {
      void qc.invalidateQueries({ queryKey: qk.notifications });
      void qc.invalidateQueries({ queryKey: qk.unread });
      const url = typeof n.data.url === 'string' ? n.data.url : null;
      toast(n.title, {
        description: n.body ?? undefined,
        action: url ? { label: 'Open', onClick: () => router.push(url) } : undefined,
      });
    };
    socket.on('notification:new', onNotification);
    return () => {
      socket.off('notification:new', onNotification);
    };
  }, [qc, router]);
}

/** Document-scoped events that are not part of the Yjs doc (title, comments, boards, presence). */
export function useDocumentRealtime(docId: string, workspaceId: string): void {
  const qc = useQueryClient();
  useEffect(() => {
    const socket = getSocket();
    const onDocChanged = (e: { docId: string }) => {
      if (e.docId !== docId) return;
      void qc.invalidateQueries({ queryKey: qk.document(docId) });
      void qc.invalidateQueries({ queryKey: qk.documents(workspaceId) });
    };
    const onComment = (e: { docId: string }) => {
      if (e.docId === docId) void qc.invalidateQueries({ queryKey: qk.comments(docId) });
    };
    const onBoard = (e: { docId: string }) => {
      if (e.docId === docId) void qc.invalidateQueries({ queryKey: qk.board(docId) });
    };
    const onVersion = (e: { docId: string; versionNumber: number }) => {
      if (e.docId !== docId) return;
      void qc.invalidateQueries({ queryKey: qk.versions(docId) });
      toast.success(`Restored version ${e.versionNumber}`);
    };
    const onAccess = (e: { docId: string }) => {
      if (e.docId !== docId) return;
      void qc.invalidateQueries({ queryKey: qk.document(docId) });
      void qc.invalidateQueries({ queryKey: qk.permissions(docId) });
    };
    const onPresence = (p: { docId: string; users: import('@syncspace/shared').PresenceUser[] }) =>
      usePresence.getState().setDoc(p.docId, p.users);
    socket.on('document:changed', onDocChanged);
    socket.on('comment:changed', onComment);
    socket.on('board:changed', onBoard);
    socket.on('version:restored', onVersion);
    socket.on('doc:access-changed', onAccess);
    socket.on('presence:doc', onPresence);
    return () => {
      socket.off('document:changed', onDocChanged);
      socket.off('comment:changed', onComment);
      socket.off('board:changed', onBoard);
      socket.off('version:restored', onVersion);
      socket.off('doc:access-changed', onAccess);
      socket.off('presence:doc', onPresence);
    };
  }, [docId, workspaceId, qc]);
}

/** Joins a document room without Yjs (Kanban boards). Re-joins on reconnect. */
export function useDocRoom(docId: string): void {
  useEffect(() => {
    const socket = getSocket();
    const join = () => socket.emit('doc:join', { docId }, () => undefined);
    if (socket.connected) join();
    socket.on('connect', join);
    return () => {
      socket.off('connect', join);
      if (socket.connected) socket.emit('doc:leave', { docId });
    };
  }, [docId]);
}
