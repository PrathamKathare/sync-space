'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { useCreateWorkspace } from '@/lib/queries';

export function CreateWorkspaceForm({ onCreated }: { onCreated?: () => void }) {
  const [name, setName] = useState('');
  const create = useCreateWorkspace();
  const router = useRouter();
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        try {
          const ws = await create.mutateAsync({ name: name.trim() });
          onCreated?.();
          router.push(`/w/${ws.id}`);
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="ws-name">Workspace name</Label>
        <Input
          id="ws-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Acme Inc."
          maxLength={80}
        />
      </div>
      <Button type="submit" className="w-full" disabled={!name.trim() || create.isPending}>
        {create.isPending && <Spinner />} Create workspace
      </Button>
    </form>
  );
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a workspace</DialogTitle>
          <DialogDescription>
            Workspaces keep a team&apos;s pages, boards and members separate.
          </DialogDescription>
        </DialogHeader>
        <CreateWorkspaceForm onCreated={() => onOpenChange(false)} />
        <DialogFooter />
      </DialogContent>
    </Dialog>
  );
}
