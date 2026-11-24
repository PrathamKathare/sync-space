'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, LogOut, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { hasWorkspaceRole, type WorkspaceRole } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label, NativeSelect } from '@/components/ui/input';
import { Avatar, Badge, Card, Spinner } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { useWorkspacePresence } from '@/lib/presence-store';
import { qk, useInvitations, useMembers, useUpdateWorkspace, useWorkspace } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';

const ROLE_HELP: Record<WorkspaceRole, string> = {
  OWNER: 'Full control, including deleting the workspace',
  ADMIN: 'Manage members, invitations and settings',
  MEMBER: 'Create and edit workspace pages',
  GUEST: 'Only documents explicitly shared with them',
};

export default function WorkspaceSettings() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: ws } = useWorkspace(workspaceId);
  const { data: members } = useMembers(workspaceId);
  const isAdmin = hasWorkspaceRole(ws?.role, 'ADMIN');
  const isOwner = ws?.role === 'OWNER';
  const { data: invitations } = useInvitations(workspaceId, isAdmin);
  const update = useUpdateWorkspace(workspaceId);
  const me = useAuth((s) => s.user);
  const presence = useWorkspacePresence(workspaceId);
  const online = useMemo(() => new Set(presence.map((u) => u.userId)), [presence]);
  const qc = useQueryClient();
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('MEMBER');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteText, setDeleteText] = useState('');

  useEffect(() => {
    if (ws) {
      setName(ws.name);
      setDescription(ws.description ?? '');
    }
  }, [ws]);

  if (!ws) return null;
  const refreshMembers = () => qc.invalidateQueries({ queryKey: qk.members(workspaceId) });

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    try {
      const res = await api<{ invitation: { inviteUrl: string } }>(`/workspaces/${workspaceId}/invitations`, {
        body: { email: inviteEmail, role: inviteRole },
      });
      setInviteLink(res.invitation.inviteUrl);
      setInviteEmail('');
      toast.success('Invitation sent');
      void qc.invalidateQueries({ queryKey: qk.invitations(workspaceId) });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setInviting(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-8 px-8 py-10">
        <div>
          <h1 className="text-2xl font-semibold">Workspace settings</h1>
          <p className="text-sm text-muted-foreground">
            Your role: {ws.role.toLowerCase()} — {ROLE_HELP[ws.role]}
          </p>
        </div>

        <Card className="space-y-4 p-6">
          <h2 className="font-semibold">General</h2>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await update.mutateAsync({ name: name.trim(), description: description.trim() });
                toast.success('Saved');
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="ws-name">Name</Label>
              <Input
                id="ws-name"
                value={name}
                disabled={!isAdmin}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ws-desc">Description</Label>
              <Input
                id="ws-desc"
                value={description}
                disabled={!isAdmin}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
              />
            </div>
            {isAdmin && (
              <Button type="submit" disabled={update.isPending || !name.trim()}>
                Save changes
              </Button>
            )}
          </form>
        </Card>

        {isAdmin && (
          <Card className="space-y-4 p-6">
            <h2 className="flex items-center gap-2 font-semibold">
              <UserPlus className="size-4" /> Invite people
            </h2>
            <form onSubmit={invite} className="flex flex-wrap gap-2">
              <Input
                type="email"
                required
                placeholder="teammate@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="min-w-56 flex-1"
                data-testid="invite-email"
              />
              <NativeSelect
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                aria-label="Role"
              >
                {isOwner && <option value="ADMIN">Admin</option>}
                <option value="MEMBER">Member</option>
                <option value="GUEST">Guest</option>
              </NativeSelect>
              <Button type="submit" disabled={inviting} data-testid="invite-submit">
                {inviting && <Spinner />} Send invite
              </Button>
            </form>
            {inviteLink && (
              <div className="flex items-center gap-2 rounded-md bg-muted p-2 text-xs">
                <code className="flex-1 truncate" data-testid="invite-link">
                  {inviteLink}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await navigator.clipboard.writeText(inviteLink);
                    toast.success('Invite link copied');
                  }}
                >
                  <Copy /> Copy
                </Button>
              </div>
            )}
            {invitations && invitations.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">Pending invitations</p>
                {invitations.map((i) => (
                  <div key={i.id} className="flex items-center gap-3 text-sm">
                    <span className="flex-1 truncate">{i.email}</span>
                    <Badge variant="outline">{i.role.toLowerCase()}</Badge>
                    <span className="text-xs text-muted-foreground">expires {timeAgo(i.expiresAt)}</span>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Revoke invitation"
                      onClick={async () => {
                        await api(`/workspaces/${workspaceId}/invitations/${i.id}`, {
                          method: 'DELETE',
                        }).catch((err: unknown) => toast.error(errorMessage(err)));
                        void qc.invalidateQueries({ queryKey: qk.invitations(workspaceId) });
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <Card className="p-6">
          <h2 className="mb-4 font-semibold">Members ({members?.length ?? 0})</h2>
          <div className="divide-y">
            {members?.map((m) => {
              const isMe = m.userId === me?.id;
              const canChange = isAdmin && !isMe && m.role !== 'OWNER' && (isOwner || m.role !== 'ADMIN');
              return (
                <div key={m.userId} className="flex items-center gap-3 py-3" data-testid="member-row">
                  <span className="relative">
                    <Avatar name={m.user.name} color={m.user.color} src={m.user.avatarUrl} size={32} />
                    {online.has(m.userId) && (
                      <span className="absolute bottom-0 right-0 size-2.5 rounded-full bg-success ring-2 ring-card" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {m.user.name} {isMe && <span className="text-muted-foreground">(you)</span>}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {m.user.email} ·{' '}
                      {online.has(m.userId)
                        ? 'online now'
                        : m.user.lastSeenAt
                          ? `last seen ${timeAgo(m.user.lastSeenAt)}`
                          : 'never seen'}
                    </div>
                  </div>
                  {canChange ? (
                    <NativeSelect
                      value={m.role}
                      aria-label={`Role for ${m.user.name}`}
                      onChange={async (e) => {
                        try {
                          await api(`/workspaces/${workspaceId}/members/${m.userId}`, {
                            method: 'PATCH',
                            body: { role: e.target.value },
                          });
                          await refreshMembers();
                        } catch (err) {
                          toast.error(errorMessage(err));
                        }
                      }}
                    >
                      {isOwner && <option value="ADMIN">Admin</option>}
                      <option value="MEMBER">Member</option>
                      <option value="GUEST">Guest</option>
                    </NativeSelect>
                  ) : (
                    <Badge variant={m.role === 'OWNER' ? 'default' : 'secondary'}>
                      {m.role.toLowerCase()}
                    </Badge>
                  )}
                  {canChange && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove ${m.user.name}`}
                      onClick={async () => {
                        if (!confirm(`Remove ${m.user.name} from ${ws.name}?`)) return;
                        try {
                          await api(`/workspaces/${workspaceId}/members/${m.userId}`, { method: 'DELETE' });
                          await refreshMembers();
                        } catch (err) {
                          toast.error(errorMessage(err));
                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  )}
                  {isOwner && !isMe && m.role !== 'GUEST' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (!confirm(`Make ${m.user.name} the owner? You will become an admin.`)) return;
                        try {
                          await api(`/workspaces/${workspaceId}/transfer-ownership`, {
                            body: { userId: m.userId },
                          });
                          await refreshMembers();
                          void qc.invalidateQueries({ queryKey: qk.workspace(workspaceId) });
                        } catch (err) {
                          toast.error(errorMessage(err));
                        }
                      }}
                    >
                      Make owner
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="space-y-3 border-destructive/30 p-6">
          <h2 className="font-semibold text-destructive">Danger zone</h2>
          {!isOwner && (
            <Button
              variant="outline"
              onClick={async () => {
                if (!confirm(`Leave ${ws.name}?`)) return;
                try {
                  await api(`/workspaces/${workspaceId}/leave`, { method: 'POST' });
                  await qc.invalidateQueries({ queryKey: qk.workspaces });
                  router.replace('/w');
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
            >
              <LogOut /> Leave workspace
            </Button>
          )}
          {isOwner && (
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete workspace
            </Button>
          )}
        </Card>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {ws.name}?</DialogTitle>
            <DialogDescription>
              This permanently deletes every page, board, whiteboard, comment and file in this workspace. This
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-delete">Type the workspace name to confirm</Label>
            <Input
              id="confirm-delete"
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
              placeholder={ws.name}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleteText !== ws.name}
              onClick={async () => {
                try {
                  await api(`/workspaces/${workspaceId}`, { method: 'DELETE' });
                  localStorage.removeItem('ss-last-ws');
                  await qc.invalidateQueries({ queryKey: qk.workspaces });
                  router.replace('/w');
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
            >
              Delete forever
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
