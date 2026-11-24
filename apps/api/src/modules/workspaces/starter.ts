import { POSITION_STEP } from '@syncspace/shared';
import type { Tx } from '../../lib/prisma.js';
import { buildPageState } from '../../realtime/yjs/content.js';

/** Gives every new workspace a welcome page and a starter Kanban board. */
export async function seedWorkspaceContent(tx: Tx, workspaceId: string, userId: string): Promise<void> {
  const state = buildPageState([
    { type: 'heading', level: 1, content: ['Welcome to SyncSpace 👋'] },
    {
      type: 'paragraph',
      content: [
        'This page is ',
        { text: 'collaborative', marks: { bold: {} } },
        ': open it in two browser windows and type — changes, cursors and selections sync in real time.',
      ],
    },
    { type: 'heading', level: 2, content: ['Things to try'] },
    {
      type: 'bulletList',
      items: [
        ['Create pages, whiteboards and Kanban boards from the sidebar'],
        ['Select text and leave a comment, then mention a teammate with @'],
        ['Open ', { text: 'History', marks: { italic: {} } }, ' to save and restore versions'],
        ['Invite teammates from workspace settings'],
      ],
    },
    { type: 'blockquote', content: ['Tip: press Ctrl/⌘ + K to search everything.'] },
  ]);

  const page = await tx.document.create({
    data: {
      workspaceId,
      type: 'PAGE',
      title: 'Getting started',
      icon: '👋',
      position: POSITION_STEP,
      createdById: userId,
      searchText: 'Welcome to SyncSpace collaborative pages whiteboards kanban comments history invite',
    },
  });
  await tx.ySnapshot.create({ data: { documentId: page.id, state: Buffer.from(state), lastUpdateId: 0n } });

  const board = await tx.document.create({
    data: {
      workspaceId,
      type: 'BOARD',
      title: 'Team board',
      icon: '📋',
      position: POSITION_STEP * 2,
      createdById: userId,
    },
  });
  const titles = ['To do', 'In progress', 'Done'];
  const columns = await Promise.all(
    titles.map((title, i) =>
      tx.boardColumn.create({ data: { documentId: board.id, title, position: (i + 1) * POSITION_STEP } }),
    ),
  );
  await tx.boardCard.createMany({
    data: [
      {
        documentId: board.id,
        columnId: columns[0]!.id,
        title: 'Invite your team',
        position: POSITION_STEP,
        createdById: userId,
        labels: ['setup'],
      },
      {
        documentId: board.id,
        columnId: columns[0]!.id,
        title: 'Sketch ideas on a whiteboard',
        position: POSITION_STEP * 2,
        createdById: userId,
        labels: [],
      },
      {
        documentId: board.id,
        columnId: columns[1]!.id,
        title: 'Write the project brief',
        position: POSITION_STEP,
        createdById: userId,
        labels: ['docs'],
      },
    ],
  });
}
