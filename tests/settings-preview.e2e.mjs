import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');

const runKey = Date.now().toString(36);
const ownerName = `Fictitious Owner ${runKey}`;
const ownerEmail = `owner-${runKey}@example.test`;
const editorName = `Fictitious Editor ${runKey}`;
const editorEmail = `editor-${runKey}@example.test`;
const accountLabel = 'Fictitious OAuth Workspace';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

async function openSettings(page) {
  await page.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await page.getByLabel('Business').selectOption('demo-alpha');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Connections' }).waitFor();
}

async function invite(page, name, email, role = 'editor') {
  await page.getByRole('button', { name: 'Add team member' }).click();
  await page.getByLabel('Member name').fill(name);
  await page.getByLabel('Member email').fill(email);
  await page.getByLabel('Member role').selectOption(role);
  await page.getByRole('button', { name: 'Create access' }).click();
  await page.getByText('Team access created for this business.', { exact: true }).waitFor();
  await page.locator('.settings-member').filter({ hasText: email }).waitFor();
}

async function openScopedSettings(page) {
  await page.getByLabel('Business').waitFor();
  await page.waitForFunction(() => document.querySelector('#business')?.value === 'demo-alpha');
  await page.getByRole('heading', { name: 'Website workspace' }).waitFor();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByText('Roles apply only to Fictitious Alpha Services.', { exact: true }).waitFor();
}

try {
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
  await openSettings(admin);
  await invite(admin, ownerName, ownerEmail);
  await admin.getByLabel(`Role for ${ownerName}`).selectOption('business_owner');
  await admin.getByText('Role updated and retained in the audit trail.', { exact: true }).waitFor();

  await admin.reload({ waitUntil: 'networkidle' });
  await admin.getByLabel('Business').selectOption('demo-alpha');
  await admin.getByRole('button', { name: 'Settings' }).click();
  await admin.getByLabel(`Role for ${ownerName}`).waitFor();
  assert.equal(await admin.getByLabel(`Role for ${ownerName}`).inputValue(), 'business_owner');

  await admin.getByLabel('Fictitious account label').fill(accountLabel);
  await admin.getByRole('button', { name: 'Connect mock OAuth' }).click();
  await admin.getByText('Fictitious OAuth connection established. No external account or token was used.', { exact: true }).waitFor();
  await admin.reload({ waitUntil: 'networkidle' });
  await admin.getByLabel('Business').selectOption('demo-alpha');
  await admin.getByRole('button', { name: 'Settings' }).click();
  await admin.getByText(accountLabel, { exact: false }).waitFor();
  await admin.getByRole('button', { name: 'Revoke', exact: true }).waitFor();
  await admin.screenshot({ path: 'artifacts/settings-preview-ui.png', fullPage: true });

  admin.once('dialog', (dialog) => dialog.accept());
  await admin.getByRole('button', { name: 'Revoke', exact: true }).click();
  await admin.getByText('OAuth connection revoked and its secret reference cleared.', { exact: true }).waitFor();
  await admin.reload({ waitUntil: 'networkidle' });
  await admin.getByLabel('Business').selectOption('demo-alpha');
  await admin.getByRole('button', { name: 'Settings' }).click();
  await admin.getByText('Disconnected', { exact: true }).waitFor();

  await invite(admin, editorName, editorEmail);
  const settingsResponse = await admin.request.get(`${baseUrl}/api/businesses/demo-alpha/settings`);
  assert.equal(settingsResponse.status(), 200);
  const settings = await settingsResponse.json();
  const owner = settings.members.find((member) => member.email === ownerEmail);
  const editor = settings.members.find((member) => member.email === editorEmail);
  assert.ok(owner?.userId && editor?.userId);

  const ownerContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': owner.userId } });
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await openScopedSettings(ownerPage);
  assert.equal(await ownerPage.getByLabel('Business').inputValue(), 'demo-alpha');
  assert.equal(await ownerPage.getByLabel(`Role for ${editorName}`).count(), 0, 'Owners must not see role-change controls');
  const ownerRoleAttempt = await ownerPage.request.post(`${baseUrl}/api/businesses/demo-alpha/settings/members/${editor.membershipId}`, {
    data: { role: 'business_owner' },
  });
  assert.equal(ownerRoleAttempt.status(), 403);
  const ownerCrossBusiness = await ownerPage.request.get(`${baseUrl}/api/businesses/demo-beta/settings`);
  assert.equal(ownerCrossBusiness.status(), 403);
  await ownerContext.close();

  const editorContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': editor.userId } });
  const editorPage = await editorContext.newPage();
  await editorPage.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await openScopedSettings(editorPage);
  await editorPage.locator('button').filter({ hasText: 'Team management unavailable' }).waitFor();
  assert.equal(await editorPage.locator('button').filter({ hasText: 'Connect mock OAuth' }).isDisabled(), true);
  const editorConnectAttempt = await editorPage.request.post(`${baseUrl}/api/businesses/demo-alpha/settings/connections/mock_oauth/connect`, {
    data: { accountLabel: 'Denied fictitious account' },
  });
  assert.equal(editorConnectAttempt.status(), 403);
  const editorCrossBusiness = await editorPage.request.get(`${baseUrl}/api/businesses/demo-beta/settings`);
  assert.equal(editorCrossBusiness.status(), 403);
  await editorContext.close();

  admin.once('dialog', (dialog) => dialog.accept());
  await admin.getByRole('button', { name: `Revoke ${ownerName}` }).click();
  await admin.getByText('Business access revoked immediately.', { exact: true }).waitFor();

  const revokedContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': owner.userId } });
  const revokedPage = await revokedContext.newPage();
  const revokedResponse = await revokedPage.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  assert.equal(revokedResponse?.status(), 200);
  await revokedPage.getByText('Unable to load this business.').waitFor();
  await revokedPage.getByText('Account access is not assigned').waitFor();
  const revokedApi = await revokedPage.request.get(`${baseUrl}/api/businesses`);
  assert.equal(revokedApi.status(), 403);
  await revokedContext.close();

  admin.once('dialog', (dialog) => dialog.accept());
  await admin.getByRole('button', { name: `Revoke ${editorName}` }).click();
  await admin.getByText('Business access revoked immediately.', { exact: true }).waitFor();

  process.stdout.write(JSON.stringify({
    ok: true, retainedRole: true, retainedConnection: true, revokedConnection: true,
    ownerDeniedRoleChange: true, editorDeniedSettingsMutation: true,
    crossBusinessDenied: true, revokedAccessDenied: true,
  }) + '\n');
} finally {
  await browser.close();
}
