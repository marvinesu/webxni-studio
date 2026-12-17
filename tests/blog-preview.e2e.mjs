import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');

const slug = process.env.WEBXNI_TEST_SLUG ?? `ui-verification-${Date.now()}`;
const title = `UI verification ${slug.slice(-13)}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await page.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Blog' }).click();
  await page.getByRole('button', { name: 'Research a topic' }).click();

  await page.getByLabel('Article title').fill(title);
  await page.getByLabel('Slug').fill(slug);
  await page.getByLabel('Stage').selectOption('research');
  await page.getByLabel('Audience').fill('Fictitious preview customers');
  await page.getByLabel('Search intent').fill('Interface verification');
  await page.getByLabel('Primary keyword').fill('fictitious preview topic');
  await page.getByLabel('Outline — one heading per line').fill('Question\nVerified answer');
  await page.getByLabel('Research notes').fill('Fictitious notes created only for UI verification.');
  await page.getByLabel('Sources — one URL per line').fill('https://developers.cloudflare.com/d1/');
  await page.getByLabel('Article body').fill('Fictitious draft. It must never be published.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText('Draft saved for this business. Nothing was published.').waitFor();

  const researchColumn = page.locator('.blog-column').filter({ has: page.locator('header', { hasText: 'research' }) });
  await researchColumn.getByText(title).waitFor();
  await researchColumn.locator('.draft-card').filter({ hasText: title }).getByRole('button', { name: 'Open' }).click();
  await page.getByLabel('Stage').selectOption('draft');
  await page.getByLabel('Article body').fill('Fictitious draft updated through the interface. It must never be published.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText('Draft saved for this business. Nothing was published.').waitFor();

  const draftColumn = page.locator('.blog-column').filter({ has: page.locator('header', { hasText: 'draft' }) });
  await draftColumn.getByText(title).waitFor();
  assert.equal(await researchColumn.getByText(title).count(), 0, 'The article should leave research after its stage changes');

  await page.getByLabel('Business').selectOption('caliview');
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByText(title).count(), 0, 'Daniel’s draft must not appear in Cali View');

  await page.getByLabel('Business').selectOption('daniels');
  await page.waitForLoadState('networkidle');
  await page.getByText(title).waitFor();
  await page.screenshot({ path: 'artifacts/blog-preview-ui.png', fullPage: true });
  process.stdout.write(JSON.stringify({ ok: true, slug, title }) + '\n');
} finally {
  await browser.close();
}
