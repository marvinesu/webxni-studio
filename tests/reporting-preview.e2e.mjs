import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

function providerCard(page, name) {
  return page.locator('.reporting-card').filter({ has: page.getByRole('heading', { name }) });
}

async function waitForState(card, state) {
  await card.locator('header > b').filter({ hasText: new RegExp(`^${state}$`) }).waitFor();
}

async function selectBusiness(page, businessId) {
  await page.getByLabel('Business').selectOption(businessId);
  await page.getByRole('heading', { name: 'Search & Analytics reporting' }).waitFor();
}

try {
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  await admin.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await selectBusiness(admin, 'demo-alpha');
  await admin.getByText('Fixture data — not verified Google reporting', { exact: true }).waitFor();
  for (const provider of ['search_console', 'ga4']) {
    const reset = await admin.request.post(`${baseUrl}/api/businesses/demo-alpha/reporting/test-state`, {
      data: { provider, websiteId: 'demo-alpha-main', period: '28d', state: 'disconnected' },
    });
    assert.equal(reset.status(), 200);
  }
  await admin.reload({ waitUntil: 'networkidle' });
  await selectBusiness(admin, 'demo-alpha');

  const reportingResponse = await admin.request.get(
    `${baseUrl}/api/businesses/demo-alpha/reporting?websiteId=demo-alpha-main&period=28d`,
  );
  assert.equal(reportingResponse.status(), 200);
  const reportingPayload = await reportingResponse.text();
  assert.doesNotMatch(reportingPayload, /access_token|refresh_token|secret_reference/i);

  const searchCard = providerCard(admin, 'Google Search Console');
  const gaCard = providerCard(admin, 'Google Analytics 4');
  await waitForState(searchCard, 'disconnected');
  await waitForState(gaCard, 'disconnected');

  await admin.getByLabel('Reporting website').selectOption('demo-alpha-secondary');
  await admin.getByLabel('Reporting period').selectOption('7d');
  await admin.getByLabel('Fixture state for Google Search Console').selectOption('connected');
  await waitForState(searchCard, 'connected');
  await searchCard.getByText('Search clicks', { exact: true }).waitFor();
  await searchCard.getByText('121', { exact: true }).waitFor();
  await admin.getByLabel('Fixture state for Google Analytics 4').selectOption('stale');
  await waitForState(gaCard, 'stale');
  await gaCard.getByText('Active users', { exact: true }).waitFor();
  await admin.screenshot({ path: 'artifacts/reporting-preview-ui.png', fullPage: true });

  await admin.reload({ waitUntil: 'networkidle' });
  await selectBusiness(admin, 'demo-alpha');
  assert.equal(await admin.getByLabel('Reporting website').inputValue(), 'demo-alpha-secondary');
  assert.equal(await admin.getByLabel('Reporting period').inputValue(), '7d');
  await providerCard(admin, 'Google Search Console').getByText('121', { exact: true }).waitFor();
  await waitForState(providerCard(admin, 'Google Analytics 4'), 'stale');

  await admin.getByLabel('Fixture state for Google Search Console').selectOption('empty');
  await waitForState(providerCard(admin, 'Google Search Console'), 'empty');
  await admin.getByLabel('Fixture state for Google Search Console').selectOption('unavailable');
  await waitForState(providerCard(admin, 'Google Search Console'), 'unavailable');
  await admin.getByLabel('Fixture state for Google Search Console').selectOption('revoked');
  await waitForState(providerCard(admin, 'Google Search Console'), 'revoked');
  await admin.getByLabel('Fixture state for Google Analytics 4').selectOption('error');
  await waitForState(providerCard(admin, 'Google Analytics 4'), 'error');
  await admin.getByText('Fixture provider failure: reporting API temporarily unavailable.', { exact: true }).waitFor();
  await admin.screenshot({ path: 'artifacts/reporting-preview-states.png', fullPage: true });

  await selectBusiness(admin, 'demo-beta');
  await waitForState(providerCard(admin, 'Google Search Console'), 'disconnected');
  await waitForState(providerCard(admin, 'Google Analytics 4'), 'disconnected');
  assert.equal(await admin.getByText('121', { exact: true }).count(), 0, 'Alpha fixture metrics must not appear in Beta');

  const editorContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': 'fixture-report-editor' } });
  const editor = await editorContext.newPage();
  await editor.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await editor.getByRole('heading', { name: 'Search & Analytics reporting' }).waitFor();
  assert.equal(await editor.getByLabel('Business').inputValue(), 'demo-alpha');
  assert.equal(await editor.locator('.fixture-control').count(), 0, 'Editors may read reports but not mutate fixture state');
  const deniedMutation = await editor.request.post(`${baseUrl}/api/businesses/demo-alpha/reporting/test-state`, {
    data: { provider: 'ga4', websiteId: 'demo-alpha-main', period: '28d', state: 'connected' },
  });
  assert.equal(deniedMutation.status(), 403);
  const crossBusiness = await editor.request.get(`${baseUrl}/api/businesses/demo-beta/reporting?websiteId=demo-beta-main&period=28d`);
  assert.equal(crossBusiness.status(), 403);
  await editorContext.close();

  for (const provider of ['search_console', 'ga4']) {
    const reset = await admin.request.post(`${baseUrl}/api/businesses/demo-alpha/reporting/test-state`, {
      data: { provider, websiteId: 'demo-alpha-main', period: '28d', state: 'disconnected' },
    });
    assert.equal(reset.status(), 200);
  }

  process.stdout.write(JSON.stringify({
    ok: true, filtersPersisted: true, connected: true, stale: true, empty: true,
    unavailable: true, revoked: true, providerFailure: true,
    businessIsolation: true, editorReadOnly: true, noCredentialsExposed: true,
  }) + '\n');
} finally {
  await browser.close();
}
