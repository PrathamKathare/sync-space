import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface Session {
  context: BrowserContext;
  page: Page;
  name: string;
  email: string;
}

const run = Date.now().toString(36);
let n = 0;

/** Each user gets an isolated browser context = separate cookie jar, like a different person. */
export async function newUser(browser: Browser, name: string): Promise<Session> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const email = `${name.toLowerCase()}-${run}-${++n}@e2e.test`;
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/w$/);
  return { context, page, name, email };
}

export async function createWorkspace(s: Session, name: string): Promise<string> {
  await s.page.getByLabel('Workspace name').fill(name);
  await s.page.getByRole('button', { name: 'Create workspace' }).click();
  await s.page.waitForURL(/\/w\/[0-9a-f-]{36}$/);
  return s.page.url().split('/w/')[1]!;
}

/** Admin invites `invitee` via the settings UI; invitee accepts through the invite link. */
export async function inviteAndAccept(admin: Session, invitee: Session, workspaceId: string): Promise<void> {
  await admin.page.goto(`/w/${workspaceId}/settings`);
  await admin.page.getByTestId('invite-email').fill(invitee.email);
  await admin.page.getByTestId('invite-submit').click();
  const link = await admin.page.getByTestId('invite-link').textContent();
  expect(link).toContain('/invite/');
  await invitee.page.goto(new URL(link!).pathname);
  await invitee.page.getByTestId('accept-invite').click();
  await invitee.page.waitForURL(new RegExp(`/w/${workspaceId}$`));
}

export function editor(page: Page) {
  return page.getByTestId('editor');
}

/** Document text without remote caret widgets (their name labels are rendered inside the editor). */
export function docText(page: Page): Promise<string> {
  return editor(page).evaluate((el) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll('.collaboration-carets__caret, .collaboration-carets__label')
      .forEach((n) => n.remove());
    return clone.textContent ?? '';
  });
}
