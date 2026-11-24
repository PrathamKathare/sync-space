import Link from 'next/link';
import { ArrowRight, Columns3, FileText, History, MessageSquare, PenTool, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';

const features = [
  {
    icon: FileText,
    title: 'Real-time documents',
    body: 'Rich text with headings, tables, code, images — edited together, conflict-free (Yjs CRDT).',
  },
  {
    icon: Users,
    title: 'Live cursors & presence',
    body: 'See who is here, where they are typing and what they have selected.',
  },
  {
    icon: MessageSquare,
    title: 'Comments & mentions',
    body: 'Threaded discussions on any selection, @mentions and resolve.',
  },
  {
    icon: History,
    title: 'Version history',
    body: 'Snapshots you can preview and restore — restoring never deletes history.',
  },
  {
    icon: PenTool,
    title: 'Whiteboards',
    body: 'Sketch, add sticky notes and shapes on a shared infinite canvas.',
  },
  {
    icon: Columns3,
    title: 'Kanban boards',
    body: 'Plan work with drag-and-drop cards, assignees, labels and due dates.',
  },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-gradient-to-b from-primary/5 via-background to-background">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2 font-semibold">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            S
          </span>
          SyncSpace
        </div>
        <nav className="flex items-center gap-2">
          <Button variant="ghost" asChild>
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild>
            <Link href="/register">Get started</Link>
          </Button>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-24 pt-16">
        <section className="mx-auto max-w-3xl text-center">
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
            Your team&apos;s workspace, <span className="text-primary">in sync</span>.
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground">
            Docs, whiteboards and boards that update in real time across every browser — with presence,
            comments, notifications and full version history.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <Button size="lg" asChild>
              <Link href="/register">
                Create a workspace <ArrowRight />
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/login">I have an account</Link>
            </Button>
          </div>
        </section>
        <section className="mt-20 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.title} className="rounded-xl border bg-card p-6 shadow-xs">
              <f.icon className="size-6 text-primary" />
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
