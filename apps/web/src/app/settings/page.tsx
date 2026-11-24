'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Laptop } from 'lucide-react';
import { toast } from 'sonner';
import { USER_COLORS, type UserDTO } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Avatar, Badge, Card } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { qk, useSessions } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';

export default function AccountSettings() {
  const user = useAuth((s) => s.user)!;
  const setUser = useAuth((s) => s.setUser);
  const { data: sessions } = useSessions();
  const qc = useQueryClient();
  const [name, setName] = useState(user.name);
  const [color, setColor] = useState(user.color);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');

  return (
    <div className="min-h-dvh bg-muted/30">
      <div className="mx-auto max-w-2xl space-y-6 px-6 py-10">
        <Link
          href="/w"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Back to workspace
        </Link>
        <h1 className="text-2xl font-semibold">Account settings</h1>

        <Card className="space-y-4 p-6">
          <h2 className="font-semibold">Profile</h2>
          <div className="flex items-center gap-4">
            <Avatar name={name || user.name} color={color} src={user.avatarUrl} size={56} />
            <div className="text-sm text-muted-foreground">{user.email}</div>
          </div>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await api<{ user: UserDTO }>('/auth/me', {
                  method: 'PATCH',
                  body: { name, color },
                });
                setUser(res.user);
                toast.success('Profile updated');
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="name">Display name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </div>
            <div className="space-y-1.5">
              <Label>Cursor colour</Label>
              <div className="flex flex-wrap gap-2">
                {USER_COLORS.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setColor(c)}
                    aria-label={`Colour ${c}`}
                    className={cn(
                      'size-7 rounded-full ring-offset-2 ring-offset-card',
                      color === c && 'ring-2 ring-ring',
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <Button type="submit">Save profile</Button>
          </form>
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="font-semibold">{user.hasPassword ? 'Change password' : 'Set a password'}</h2>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api('/auth/change-password', {
                  body: { currentPassword: current || undefined, newPassword: next },
                });
                setCurrent('');
                setNext('');
                toast.success('Password updated. Other sessions were signed out.');
                void qc.invalidateQueries({ queryKey: qk.sessions });
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          >
            {user.hasPassword && (
              <Input
                type="password"
                placeholder="Current password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            )}
            <Input
              type="password"
              placeholder="New password (8+ characters, incl. a number)"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
            <Button type="submit" disabled={next.length < 8}>
              Update password
            </Button>
          </form>
        </Card>

        <Card className="space-y-3 p-6">
          <h2 className="font-semibold">Active sessions</h2>
          {sessions?.map((s) => (
            <div key={s.id} className="flex items-center gap-3 text-sm">
              <Laptop className="size-5 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate">{s.userAgent ?? 'Unknown device'}</div>
                <div className="text-xs text-muted-foreground">
                  {s.ip ?? 'unknown IP'} · signed in {timeAgo(s.createdAt)}
                </div>
              </div>
              {s.current ? (
                <Badge variant="success">This device</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }).catch((err: unknown) =>
                      toast.error(errorMessage(err)),
                    );
                    void qc.invalidateQueries({ queryKey: qk.sessions });
                  }}
                >
                  Sign out
                </Button>
              )}
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
