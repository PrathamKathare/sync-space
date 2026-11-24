/**
 * Development seed: two demo users sharing a workspace with starter content.
 * Run: pnpm db:seed   (idempotent — re-running resets the demo workspace)
 *
 * Demo credentials (local development only):
 *   ada@demo.syncspace.test    / DemoPass123
 *   grace@demo.syncspace.test  / DemoPass123
 */
import { colorForId } from '@syncspace/shared';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';
import { seedWorkspaceContent } from '../src/modules/workspaces/starter.js';

const PASSWORD = 'DemoPass123';
const USERS = [
  { email: 'ada@demo.syncspace.test', name: 'Ada Lovelace' },
  { email: 'grace@demo.syncspace.test', name: 'Grace Hopper' },
];
const WORKSPACE = 'Demo Workspace';

async function main(): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  const users = [];
  for (const u of USERS) {
    const existing = await prisma.user.findUnique({ where: { email: u.email } });
    users.push(
      existing ??
        (await prisma.user.create({
          data: { email: u.email, name: u.name, passwordHash, color: colorForId(u.email) },
        })),
    );
  }
  const [ada, grace] = users as [(typeof users)[0], (typeof users)[0]];

  // Reset only the demo workspace owned by Ada.
  const old = await prisma.workspace.findMany({
    where: { name: WORKSPACE, members: { some: { userId: ada.id, role: 'OWNER' } } },
    select: { id: true },
  });
  if (old.length) await prisma.workspace.deleteMany({ where: { id: { in: old.map((w) => w.id) } } });

  await prisma.$transaction(async (tx) => {
    const ws = await tx.workspace.create({
      data: { name: WORKSPACE, description: 'Seeded demo data', icon: '🚀' },
    });
    await tx.workspaceMember.createMany({
      data: [
        { workspaceId: ws.id, userId: ada.id, role: 'OWNER' },
        { workspaceId: ws.id, userId: grace.id, role: 'MEMBER' },
      ],
    });
    await seedWorkspaceContent(tx, ws.id, ada.id);
    console.log(`Seeded workspace "${ws.name}" (${ws.id})`);
  });
  console.log(`Demo users: ${USERS.map((u) => u.email).join(', ')} — password: ${PASSWORD}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
