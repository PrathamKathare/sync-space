import { expect, test } from '@playwright/test';
import { createWorkspace, docText, editor, inviteAndAccept, newUser } from './helpers';

test.describe('multi-user collaboration', () => {
  test('two users edit the same page in real time with cursors, presence, comments and history', async ({
    browser,
  }) => {
    const alice = await newUser(browser, 'Alice');
    const bob = await newUser(browser, 'Bob');
    const workspaceId = await createWorkspace(alice, 'E2E Team');
    await inviteAndAccept(alice, bob, workspaceId);

    // Alice creates a page; both open it.
    await alice.page.goto(`/w/${workspaceId}`);
    await alice.page.getByRole('button', { name: /New page/ }).click();
    await alice.page.waitForURL(/\/d\/[0-9a-f-]{36}$/);
    const docUrl = new URL(alice.page.url()).pathname;
    await alice.page.getByTestId('doc-title').fill('Launch plan');
    await bob.page.goto(docUrl);
    await expect(bob.page.getByTestId('doc-title')).toHaveValue('Launch plan');
    await expect(alice.page.getByTestId('sync-status')).toHaveAttribute('data-synced', 'true');
    await expect(bob.page.getByTestId('sync-status')).toHaveAttribute('data-synced', 'true');

    // Concurrent typing converges.
    await editor(alice.page).click();
    await alice.page.keyboard.type('Hello from Alice. ');
    await expect(editor(bob.page)).toContainText('Hello from Alice.');
    await editor(bob.page).click();
    await bob.page.keyboard.press('End');
    await bob.page.keyboard.type('And hello from Bob!');
    await expect(editor(alice.page)).toContainText('And hello from Bob!');
    // Both replicas converge to the identical document.
    await expect.poll(async () => (await docText(bob.page)) === (await docText(alice.page))).toBe(true);
    expect(await docText(bob.page)).toContain('Hello from Alice.');

    // Formatting syncs (bold via toolbar).
    await alice.page.keyboard.press('Enter');
    await alice.page.getByTestId('tb-bold').click();
    await alice.page.keyboard.type('Bold text');
    await expect(editor(bob.page).locator('strong')).toHaveText('Bold text');

    // Live cursor of the other user, and presence shows both.
    await expect(bob.page.locator('.collaboration-carets__label', { hasText: 'Alice' })).toBeVisible();
    await expect(alice.page.locator('header').getByTestId('presence-avatars').locator('[title]')).toHaveCount(
      2,
    );

    // Bob comments on a selection and mentions Alice → Alice gets a notification.
    await editor(bob.page).getByText('Bold text').dblclick();
    await bob.page.getByTestId('comment-selection').click();
    await bob.page.getByTestId('comment-input').fill('Looks great @Ali');
    await bob.page.keyboard.press('Enter'); // pick the mention suggestion
    await bob.page.getByTestId('comment-submit').click();
    await expect(bob.page.getByTestId('comment-thread')).toHaveCount(1);
    await expect(alice.page.getByTestId('unread-count')).toHaveText(/[1-9]/);
    await alice.page.getByTestId('toggle-comments').click();
    await expect(alice.page.getByTestId('comment-thread')).toContainText('Looks great @Alice');

    // Version history: save, change, restore — Bob sees the restored content live.
    await alice.page.getByTestId('toggle-history').click();
    await alice.page.getByTestId('save-version').click();
    await expect(alice.page.getByTestId('version-item').first()).toContainText('Saved');
    await editor(alice.page).click();
    await alice.page.keyboard.press('Control+A');
    await alice.page.keyboard.type('Everything replaced');
    await expect.poll(() => docText(bob.page)).toBe('Everything replaced');
    await alice.page.getByTestId('version-item').first().click();
    await alice.page.getByTestId('restore-version').click();
    await expect(editor(bob.page)).toContainText('And hello from Bob!');
    await expect(alice.page.getByTestId('version-item').first()).toContainText('Restored');

    await alice.context.close();
    await bob.context.close();
  });

  test('content persists across reloads and is invisible to outsiders', async ({ browser }) => {
    const owner = await newUser(browser, 'Owner');
    const outsider = await newUser(browser, 'Mallory');
    const workspaceId = await createWorkspace(owner, 'Private Team');
    await owner.page.getByRole('button', { name: /New page/ }).click();
    await owner.page.waitForURL(/\/d\/[0-9a-f-]{36}$/);
    const docUrl = new URL(owner.page.url()).pathname;
    await editor(owner.page).click();
    await owner.page.keyboard.type('Durable secret content');
    await expect(owner.page.getByTestId('sync-status')).toHaveAttribute('data-synced', 'true');
    await owner.page.waitForTimeout(800); // let the server flush to Postgres

    await owner.page.reload();
    await expect(editor(owner.page)).toContainText('Durable secret content');

    await outsider.page.goto(docUrl);
    await expect(outsider.page.getByText('Workspace not found')).toBeVisible();
    await expect(outsider.page.getByText('Durable secret content')).toHaveCount(0);
    expect(workspaceId).toBeTruthy();

    await owner.context.close();
    await outsider.context.close();
  });

  test('kanban changes appear live for other users', async ({ browser }) => {
    const alice = await newUser(browser, 'Kara');
    const bob = await newUser(browser, 'Ben');
    const workspaceId = await createWorkspace(alice, 'Board Team');
    await inviteAndAccept(alice, bob, workspaceId);
    await alice.page.goto(`/w/${workspaceId}`);
    await alice.page
      .getByRole('link', { name: /Team board/ })
      .first()
      .click();
    await alice.page.waitForURL(/\/d\//);
    await bob.page.goto(new URL(alice.page.url()).pathname);
    await expect(bob.page.getByTestId('kanban-column')).toHaveCount(3);

    await alice.page.getByTestId('add-card').first().click();
    await alice.page.getByTestId('new-card-input').fill('E2E live card');
    await alice.page.keyboard.press('Enter');
    await expect(bob.page.getByTestId('kanban-card').filter({ hasText: 'E2E live card' })).toBeVisible();

    await alice.context.close();
    await bob.context.close();
  });
});
