'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { qk, useInvitationPreview } from '@/lib/queries';

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const { data: invite, isLoading, error } = useInvitationPreview(token);
  const { status, user, bootstrap } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const next = encodeURIComponent(`/invite/${token}`);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  async function accept() {
    setPending(true);
    try {
      const res = await api<{ workspaceId: string }>(`/invitations/${token}/accept`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: qk.workspaces });
      router.replace(`/w/${res.workspaceId}`);
    } catch (err) {
      toast.error(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-primary/5 to-background px-4">
      <div className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 text-center shadow-sm">
        {isLoading || status === 'loading' ? (
          <Spinner className="size-6 text-muted-foreground" />
        ) : error || !invite ? (
          <>
            <h1 className="text-lg font-semibold">Invitation not found</h1>
            <p className="text-sm text-muted-foreground">This link is invalid or was revoked.</p>
          </>
        ) : invite.accepted || invite.expired ? (
          <>
            <h1 className="text-lg font-semibold">
              {invite.accepted ? 'Invitation already used' : 'Invitation expired'}
            </h1>
            <p className="text-sm text-muted-foreground">
              Ask {invite.invitedBy ?? 'the workspace admin'} for a new invitation.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {invite.invitedBy ?? 'Someone'} invited you to join
            </p>
            <h1 className="text-xl font-semibold">{invite.workspaceName}</h1>
            <p className="text-xs text-muted-foreground">
              as a {invite.role.toLowerCase()} · sent to {invite.email}
            </p>
            {status === 'authenticated' ? (
              user?.email === invite.email ? (
                <Button
                  className="w-full"
                  onClick={() => void accept()}
                  disabled={pending}
                  data-testid="accept-invite"
                >
                  {pending && <Spinner />} Accept invitation
                </Button>
              ) : (
                <p className="rounded-md bg-amber-500/10 p-3 text-sm text-amber-700">
                  You are signed in as {user?.email}. Sign in with {invite.email} to accept.
                </p>
              )
            ) : (
              <div className="space-y-2">
                <Button className="w-full" asChild>
                  <Link href={`/register?next=${next}`}>Create account</Link>
                </Button>
                <Button className="w-full" variant="outline" asChild>
                  <Link href={`/login?next=${next}`}>I already have an account</Link>
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
