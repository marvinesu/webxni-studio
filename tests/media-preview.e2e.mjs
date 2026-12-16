import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');

const runKey = Date.now().toString(36);
const filename = `fixture-media-${runKey}.png`;
const altText = 'Fictitious one pixel image for isolated media verification';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const png=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='rgb('+[...crypto.getRandomValues(new Uint8Array(3))].join(',')+')';
    ctx.fillRect(0,0,1,1);
    return canvas.toDataURL().split(',')[1];
  }),'base64');
  await page.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Media' }).click();
  await page.getByRole('heading', { name: 'Media library' }).waitFor();

  await page.getByRole('button', { name: 'Upload media' }).click();
  await page.getByLabel('Media file').setInputFiles({ name: 'blocked.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await page.getByLabel('Media alt text').fill('Blocked synthetic vector');
  await page.getByRole('button', { name: 'Upload to R2' }).click();
  await page.getByText(/Supported formats:/).waitFor();

  await page.getByLabel('Media file').setInputFiles({ name: filename, mimeType: 'image/png', buffer: png });
  await page.getByLabel('Media alt text').fill('');
  await page.getByRole('button', { name: 'Upload to R2' }).click();
  await page.getByText('Images require alt text between 3 and 240 characters', { exact: true }).waitFor();

  await page.getByLabel('Media file').setInputFiles({ name: filename, mimeType: 'image/png', buffer: png });
  await page.getByLabel('Media alt text').fill(altText);
  await page.getByRole('button', { name: 'Upload to R2' }).click();
  await page.getByText('Media uploaded securely to this business library.', { exact: true }).waitFor();
  const card = page.locator('.media-card').filter({ hasText: filename });
  await card.waitFor();
  const image = card.getByRole('img', { name: altText });
  await image.waitFor();
  const contentResponse = await page.request.get(new URL(await image.getAttribute('src'), baseUrl).toString());
  assert.equal(contentResponse.status(), 200);
  assert.equal(contentResponse.headers()['content-type'], 'image/png');
  assert.equal(contentResponse.headers()['x-robots-tag'], 'noindex,nofollow');

  const danielsAssets = await page.request.get(`${baseUrl}/api/businesses/daniels/media`);
  const uploaded = (await danielsAssets.json()).assets.find((asset) => asset.filename === filename);
  assert.ok(uploaded?.id);
  const crossBusinessContent = await page.request.get(`${baseUrl}/api/businesses/caliview/media/${uploaded.id}/content`);
  assert.equal(crossBusinessContent.status(), 404);

  await page.getByLabel('Business').selectOption('caliview');
  await page.getByRole('heading', { name: 'Media library' }).waitFor();
  assert.equal(await page.getByText(filename, { exact: true }).count(), 0, 'Daniel’s media must not appear in Cali View');

  await page.getByLabel('Business').selectOption('daniels');
  await page.getByRole('heading', { name: 'Media library' }).waitFor();
  const restoredCard = page.locator('.media-card').filter({ hasText: filename });
  await restoredCard.waitFor();
  page.once('dialog', (dialog) => dialog.accept());
  await restoredCard.getByRole('button', { name: `Archive ${filename}` }).click();
  await page.getByText('Media archived. The original object was retained for recovery.', { exact: true }).waitFor();
  assert.equal(await page.getByText(filename, { exact: true }).count(), 0);
  const archivedContent = await page.request.get(`${baseUrl}/api/businesses/daniels/media/${uploaded.id}/content`);
  assert.equal(archivedContent.status(), 404);

  process.stdout.write(JSON.stringify({
    ok: true,
    unsafeTypeRejected: true,
    imageAltRequired: true,
    contentProtected: true,
    businessIsolation: true,
    archivedFromDelivery: true,
  }) + '\n');
} finally {
  await browser.close();
}
