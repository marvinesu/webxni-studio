import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');
const runKey = Date.now().toString(36);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
  await page.route('**/api/businesses/daniels/websites/daniels-main/onboarding/discovery', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ discovery: {
        websiteId: 'daniels-main', domain: 'danielslockkey.com', checkedAt: new Date().toISOString(), state: 'ready',
        homepageStatus: 200, robotsStatus: 200, robotsAllowsSampling: true,
        sitemapUrls: ['https://danielslockkey.com/sitemap-index.xml'],
        pages: [{ url: 'https://danielslockkey.com/', path: '/', title: "Daniel's Lock & Key", headline: 'Los Angeles locksmith', metaDescription: 'Fixture metadata', source: 'homepage' }],
        media: [{ url: 'https://danielslockkey.com/logo.svg', sourcePage: 'https://danielslockkey.com/', altText: 'Daniel logo', sameHost: true }],
        contentSignals: ["Daniel's Lock & Key", 'Los Angeles locksmith'], errors: [],
        limits: { pagesReturned: 1, pagesSampled: 1, mediaReturned: 1 },
      } }),
    });
  });
  await page.route('**/api/businesses/daniels/websites/daniels-main/onboarding/media-import', async (route) => {
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ asset: {
      id: 'fixture-import', mediaType: 'image', filename: 'logo.svg', mimeType: 'image/png', bytes: 128,
      altText: 'Daniel logo', metadata: { importMode: 'reviewed' }, createdAt: new Date().toISOString(),
      contentUrl: '/api/businesses/daniels/media/fixture-import/content',
    } }) });
  });
  await page.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Bring a website into Studio' }).waitFor();

  await page.getByRole('button', { name: 'Inspect public site' }).click();
  await page.getByText('Content signals — not ranking keywords', { exact: true }).waitFor({ timeout: 30_000 });
  const pagesFound = Number(await page.locator('.onboarding-summary > div').filter({ hasText: 'Pages found' }).locator('strong').innerText());
  assert.ok(pagesFound > 0, 'The registered public website should return at least one page');
  await page.getByRole('button', { name: 'Import to R2' }).click();
  await page.getByText('Image copied to the isolated R2 media library. The live website was not changed.', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Open safe editor' }).click();
  await page.getByLabel('Primary headline').fill('Emergency locksmith preview');
  await page.getByLabel('Meta description').fill('A structured preview that does not change the live website.');
  await page.getByRole('button', { name: '＋ Text section' }).click();
  await page.getByLabel('Section 1 heading').fill('Residential locksmith services');
  await page.getByLabel('Section 1 body').fill('Rekeying, lock repair and installation presented through the structured adapter.');
  await page.locator('.visual-hero').getByText('Emergency locksmith preview', { exact: true }).waitFor();
  await page.locator('.visual-search').getByText('A structured preview that does not change the live website.', { exact: true }).waitFor();
  await page.locator('.visual-section').getByText('Residential locksmith services', { exact: true }).waitFor();

  await page.getByRole('button', { name: '＋ New website' }).click();
  await page.getByLabel('New website name').fill(`Fictitious Onboarding Site ${runKey}`);
  await page.getByLabel('New website domain').fill(`onboarding-${runKey}.example.test`);
  await page.getByLabel('New website repository').fill(`example/onboarding-${runKey}`);
  await page.getByRole('button', { name: 'Save onboarding draft' }).click();
  await page.getByText('Onboarding draft saved in D1. It has not been approved or registered.', { exact: true }).waitFor();
  const manifest = await page.locator('.manifest-preview pre').innerText();
  assert.match(manifest, /"status": "onboarding-draft"/);
  assert.match(manifest, new RegExp(`"canonicalDomain": "onboarding-${runKey}\\.example\\.test"`));
  const draftRow = page.locator('.onboarding-drafts article').filter({ hasText: `onboarding-${runKey}.example.test` });
  await draftRow.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('Exact onboarding record approved.', { exact: true }).waitFor();
  await draftRow.getByRole('button', { name: 'Register website' }).click();
  await page.getByText('Website registered in Studio. Refresh the workspace when you are ready to load it.', { exact: true }).waitFor();

  await page.screenshot({ path: 'artifacts/onboarding-preview-ui.png', fullPage: true });
  process.stdout.write(JSON.stringify({ ok: true, pagesFound, selectiveMediaImport: true, adapterVisualBuilder: true, persistedOnboarding: true }) + '\n');
} finally {
  await browser.close();
}
