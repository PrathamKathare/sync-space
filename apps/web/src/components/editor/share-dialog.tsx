'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Globe, Link2, Lock, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DocRole, DocumentDTO } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Avatar, Spinner } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { qk, usePermissions, useUpdateDocument } from '@/lib/queries';

export function ShareDialog({
  doc,
  open,
  onOpenChange,
  canManage,
}: {
  doc: DocumentDTO;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  canManage: boolean;
}) {
  const { data } = usePermissions(doc.id, open);
  const update = useUpdateDocument(doc.id, doc.workspaceId);
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<DocRole>('EDITOR');
  const [pending, setPending] = useState(false);
  const visibility = data?.visibility ?? doc.visibility;

  async function share(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await api(`/documents/${doc.id}/permissions`, { body: { email, role } });
      setEmail('');
      toast.success('Shared');
      await qc.invalidateQueries({ queryKey: qk.permissions(doc.id) });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Share “{doc.title || 'Untitled'}”</DialogTitle>
          <DialogDescription>
            People outside the workspace become guests who can only see what you share.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between rounded-lg border p-3">
          <div className="flex items-center gap-3">
            {visibility === 'WORKSPACE' ? (
              <Globe className="size-5 text-primary" />
            ) : (
              <Lock className="size-5 text-amber-500" />
            )}
            <div>
              <div className="text-sm font-medium">
                {visibility === 'WORKSPACE' ? 'Everyone in the workspace' : 'Private'}
              </div>
              <div className="text-xs text-muted-foreground">
                {visibility === 'WORKSPACE'
                  ? 'Members can edit; guests need an invite'
                  : 'Only you, admins and people below'}
              </div>
            </div>
          </div>
          {canManage && (
            <NativeSelect
              value={visibility}
              onChange={async (e) => {
                try {
                  await update.mutateAsync({ visibility: e.target.value as 'WORKSPACE' | 'PRIVATE' });
                  await qc.invalidateQueries({ queryKey: qk.permissions(doc.id) });
                } catch (err) {
                  toast.error(errorMessage(err));
                }
              }}
              aria-label="Visibility"
            >
              <option value="WORKSPACE">Workspace</option>
              <option value="PRIVATE">Private</option>
            </NativeSelect>
          )}
        </div>

        {canManage && (
          <form onSubmit={share} className="flex gap-2">
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              aria-label="Email to share with"
            />
            <NativeSelect value={role} onChange={(e) => setRole(e.target.value as DocRole)} aria-label="Role">
              <option value="EDITOR">Can edit</option>
              <option value="COMMENTER">Can comment</option>
              <option value="VIEWER">Can view</option>
            </NativeSelect>
            <Button type="submit" disabled={pending || !email}>
              {pending && <Spinner />} Share
            </Button>
          </form>
        )}

        <div className="space-y-1">
          {data?.permissions.length === 0 && (
            <p className="text-sm text-muted-foreground">No one has been added individually.</p>
          )}
          {data?.permissions.map((p) => (
            <div key={p.userId} className="flex items-center gap-3 rounded-md px-1 py-1.5">
              <Avatar name={p.user.name} color={p.user.color} src={p.user.avatarUrl} size={28} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{p.user.name}</div>
                <div className="truncate text-xs text-muted-foreground">{p.user.email}</div>
              </div>
              <span className="text-xs capitalize text-muted-foreground">{p.role.toLowerCase()}</span>
              {canManage && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${p.user.name}`}
                  onClick={async () => {
                    try {
                      await api(`/documents/${doc.id}/permissions/${p.userId}`, { method: 'DELETE' });
                      await qc.invalidateQueries({ queryKey: qk.permissions(doc.id) });
                    } catch (err) {
                      toast.error(errorMessage(err));
                    }
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
        </div>

        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(window.location.href);
            toast.success('Link copied');
          }}
        >
          <Link2 /> Copy link
        </Button>
      </DialogContent>
    </Dialog>
  );
}
