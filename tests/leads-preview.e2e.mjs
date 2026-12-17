import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');

const leadName = 'Fictitious Preview Lead';
const noteText = `Synthetic follow-up note ${Date.now().toString(36)} added through the Leads interface.`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
  await page.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Leads' }).click();
  await page.getByRole('row').filter({ hasText: leadName }).waitFor();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  await download.saveAs('artifacts/leads-preview.csv');
  const csv = await readFile('artifacts/leads-preview.csv', 'utf8');
  assert.match(csv, /Fictitious Preview Lead/);
  assert.match(csv, /preview-lead@example\.com/);

  const row = page.getByRole('row').filter({ hasText: leadName });
  await row.getByRole('button', { name: 'View' }).click();
  await page.getByRole('heading', { name: leadName }).waitFor();
  await page.getByLabel('Lead status', { exact: true }).selectOption('contacted');
  await page.getByLabel('Assigned to').selectOption({ index: 1 });
  const assignedOption = await page.getByLabel('Assigned to').locator('option:checked').textContent();
  const assignedName = assignedOption?.split(' · ')[0] ?? '';
  assert.ok(assignedName);
  await page.getByRole('button', { name: 'Save lead' }).click();
  await page.getByText('Lead status and assignment saved.').waitFor();

  await page.getByLabel('New internal note').fill(noteText);
  await page.getByRole('button', { name: 'Add note' }).click();
  await page.getByText('Internal note added.', { exact: true }).waitFor();
  await page.locator('.lead-notes article').filter({ hasText: noteText }).waitFor();
  await page.screenshot({ path: 'artifacts/leads-preview-ui.png', fullPage: true });

  await page.getByLabel('Business').selectOption('caliview');
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByText(leadName).count(), 0, 'Daniel’s lead must not appear in Cali View');

  await page.getByLabel('Business').selectOption('daniels');
  await page.waitForLoadState('networkidle');
  const updatedRow = page.getByRole('row').filter({ hasText: leadName });
  await updatedRow.getByText('contacted', { exact: true }).waitFor();
  await updatedRow.getByText(assignedName, { exact: true }).waitFor();
  process.stdout.write(JSON.stringify({ ok: true, lead: leadName, status: 'contacted', assignedName, note: true, csv: true, isolated: true }) + '\n');
} finally {
  await browser.close();
}
