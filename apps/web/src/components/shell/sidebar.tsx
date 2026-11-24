'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Check,
  ChevronsUpDown,
  FolderOpen,
  Home,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Trash2,
  UserCog,
} from 'lucide-react';
import { hasWorkspaceRole, type WorkspaceDTO } from '@syncspace/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, Skeleton } from '@/components/ui/misc';
import { useAuth } from '@/lib/auth-store';
import { clearOfflineCache } from '@/lib/collab';
import { useWorkspacePresence } from '@/lib/presence-store';
import { useDocuments, useWorkspaces } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { CreateWorkspaceDialog } from './create-workspace-dialog';
import { DocTree } from './doc-tree';
import { NotificationsButton } from './notifications';
import { PresenceAvatars } from './presence-avatars';
import { SearchDialog } from './search-dialog';
import { toggleTheme } from './theme';

function NavLink({
  href,
  icon: Icon,
  children,
  onClick,
}: {
  href?: string;
  icon: typeof Home;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  const pathname = usePathname();
  const active = href && pathname === href;
  const cls = cn(
    'flex h-7 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground',
    active && 'bg-accent text-foreground font-medium',
  );
  if (!href) {
    return (
      <button className={cls} onClick={onClick}>
        <Icon className="size-4" /> {children}
      </button>
    );
  }
  return (
    <Link href={href} className={cls}>
      <Icon className="size-4" /> {children}
    </Link>
  );
}

export function Sidebar({ workspace }: { workspace: WorkspaceDTO }) {
  const { data: workspaces } = useWorkspaces();
  const { data: docs, isLoading } = useDocuments(workspace.id);
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const online = useWorkspacePresence(workspace.id);
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const base = `/w/${workspace.id}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r bg-sidebar">
      <div className="p-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
            data-testid="workspace-switcher"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">
              {workspace.icon || workspace.name[0]?.toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{workspace.name}</div>
              <div className="text-xs capitalize text-muted-foreground">{workspace.role.toLowerCase()}</div>
            </div>
            <ChevronsUpDown className="size-4 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60" align="start">
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            {workspaces?.map((w) => (
              <DropdownMenuItem key={w.id} onSelect={() => router.push(`/w/${w.id}`)}>
                <span className="flex size-5 items-center justify-center rounded bg-primary/15 text-[11px] font-semibold text-primary">
                  {w.icon || w.name[0]?.toUpperCase()}
                </span>
                <span className="flex-1 truncate">{w.name}</span>
                {w.id === workspace.id && <Check />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setCreateOpen(true)}>
              <Plus /> Create workspace
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <nav className="space-y-0.5 px-2">
        <NavLink icon={Search} onClick={() => setSearchOpen(true)}>
          Search <kbd className="ml-auto rounded border bg-background px-1 text-[10px]">Ctrl K</kbd>
        </NavLink>
        <NavLink href={base} icon={Home}>
          Home
        </NavLink>
        <NotificationsButton />
        <NavLink href={`${base}/files`} icon={FolderOpen}>
          Files
        </NavLink>
        {hasWorkspaceRole(workspace.role, 'MEMBER') && (
          <NavLink href={`${base}/trash`} icon={Trash2}>
            Trash
          </NavLink>
        )}
        <NavLink href={`${base}/settings`} icon={Settings}>
          Settings & members
        </NavLink>
      </nav>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {isLoading ? (
          <div className="space-y-2 p-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-5" />
            ))}
          </div>
        ) : (
          <DocTree
            workspaceId={workspace.id}
            docs={docs ?? []}
            canCreateRoot={hasWorkspaceRole(workspace.role, 'MEMBER')}
          />
        )}
      </div>

      <div className="border-t p-2">
        {online.length > 0 && (
          <div className="flex items-center justify-between px-2 pb-2">
            <span className="text-xs text-muted-foreground">{online.length} online</span>
            <PresenceAvatars users={online} size={22} selfId={user?.id} />
          </div>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
            data-testid="user-menu"
          >
            {user && <Avatar name={user.name} color={user.color} src={user.avatarUrl} size={26} />}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{user?.name}</div>
              <div className="truncate text-xs text-muted-foreground">{user?.email}</div>
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onSelect={() => router.push('/settings')}>
              <UserCog /> Account settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleTheme}>
              <Moon /> Toggle dark mode
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                await logout();
                await clearOfflineCache();
                router.replace('/login');
              }}
            >
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <SearchDialog workspaceId={workspace.id} open={searchOpen} onOpenChange={setSearchOpen} />
      <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} />
    </aside>
  );
}
