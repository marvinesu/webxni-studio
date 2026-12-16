import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const baseUrl = process.env.WEBXNI_PREVIEW_URL;
if (!baseUrl) throw new Error('WEBXNI_PREVIEW_URL is required');
const runKey = Date.now().toString(36);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true });

async function selectBusiness(page, businessId) {
  await page.getByLabel('Business').selectOption(businessId);
  await page.getByRole('heading', { name: 'Website workspace' }).waitFor();
}

async function openEditor(page, websiteName) {
  const row = page.locator('.website-row').filter({ hasText: websiteName });
  await row.getByRole('button', { name: 'Open editor' }).click();
  await page.getByRole('heading', { name: websiteName, exact: true, level: 2 }).waitFor();
  await page.getByRole('heading', { name: 'Repository preview & publication' }).waitFor();
}

async function saveDraft(page, summary, pageTitle) {
  await page.getByLabel('Page title').fill(pageTitle);
  await page.getByLabel('Primary headline').fill(`${pageTitle} headline`);
  await page.getByLabel('Meta description').fill(`Fictitious metadata for ${pageTitle}.`);
  await page.getByLabel('Change summary').fill(summary);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText('Draft saved', { exact: true }).waitFor();
  const card = page.locator('.publication-revision').filter({ hasText: summary });
  await card.waitFor();
  return card;
}

async function publicationData(page, businessId = 'demo-alpha', websiteId = 'demo-alpha-main') {
  const response = await page.request.get(`${baseUrl}/api/businesses/${businessId}/websites/${websiteId}/publication`);
  assert.equal(response.status(), 200);
  return response.json();
}

try {
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  await admin.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await selectBusiness(admin, 'demo-alpha');
  await openEditor(admin, 'Fictitious Alpha Site');
  await admin.getByText('Local fixture — no remote operations', { exact: true }).waitFor();
  await admin.getByText('fixture-baseline-good', { exact: true }).waitFor();

  const summaryA = `Fixture revision A for exact approval ${runKey}`;
  let cardA = await saveDraft(admin, summaryA, 'Fictitious Alpha A');
  await cardA.getByRole('button', { name: 'Build fixture preview' }).click();
  await cardA.getByText(/Fixture commit/).waitFor();
  let data = await publicationData(admin);
  const revisionA = data.revisions.find((revision) => revision.summary === summaryA);
  assert.ok(revisionA?.preview?.revisionDigest);
  assert.equal(revisionA.repository, 'example/fictitious-alpha');

  const missingApproval = await admin.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${revisionA.id}/fixture-publish`,
    { data: { simulateFailure: false } },
  );
  assert.equal(missingApproval.status(), 409);
  assert.match((await missingApproval.json()).error, /approval of this exact revision/i);

  await cardA.getByRole('button', { name: 'Approve exact revision' }).click();
  await admin.getByText('Exact revision approved and recorded in the audit log.', { exact: true }).waitFor();

  const summaryB = `Fixture revision B supersedes approved draft ${runKey}`;
  let cardB = await saveDraft(admin, summaryB, 'Fictitious Alpha B');
  const staleApproval = await admin.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${revisionA.id}/fixture-publish`,
    { data: { simulateFailure: false } },
  );
  assert.equal(staleApproval.status(), 409);
  assert.match((await staleApproval.json()).error, /newer draft exists/i);

  await cardB.getByRole('button', { name: 'Build fixture preview' }).click();
  cardB = admin.locator('.publication-revision').filter({ hasText: summaryB });
  await cardB.getByRole('button', { name: 'Approve exact revision' }).click();
  await admin.getByText('Exact revision approved and recorded in the audit log.', { exact: true }).waitFor();
  cardB = admin.locator('.publication-revision').filter({ hasText: summaryB });
  await cardB.getByLabel('Simulate controlled failure').check();
  await cardB.getByRole('button', { name: 'Publish fixture revision' }).click();
  await admin.getByText('Controlled fixture failure recorded. The previous release remains active.', { exact: true }).waitFor();
  data = await publicationData(admin);
  assert.equal(data.currentRelease.fixtureCommitSha, 'fixture-baseline-good');
  assert.equal(data.attempts[0].status, 'failed');

  cardB = admin.locator('.publication-revision').filter({ hasText: summaryB });
  await cardB.getByRole('button', { name: 'Publish fixture revision' }).click();
  await admin.getByText('Fixture publication recorded. No remote repository or live website changed.', { exact: true }).waitFor();
  data = await publicationData(admin);
  const revisionB = data.revisions.find((revision) => revision.summary === summaryB);
  assert.equal(data.currentRelease.revisionId, revisionB.id);
  assert.equal(data.currentRelease.repository, 'example/fictitious-alpha');
  assert.notEqual(data.currentRelease.fixtureCommitSha, 'fixture-baseline-good');
  await admin.screenshot({ path: 'artifacts/publication-preview-published.png', fullPage: true });

  await admin.reload({ waitUntil: 'networkidle' });
  await selectBusiness(admin, 'demo-alpha');
  await openEditor(admin, 'Fictitious Alpha Site');
  await admin.getByText(data.currentRelease.fixtureCommitSha, { exact: true }).first().waitFor();
  await admin.locator('.publication-revision').filter({ hasText: summaryB }).getByText('published', { exact: true }).waitFor();

  const editorContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': 'fixture-github-editor' } });
  const editor = await editorContext.newPage({ viewport: { width: 1280, height: 900 } });
  await editor.goto(new URL('/?legacy=1',baseUrl).href, { waitUntil: 'networkidle' });
  await openEditor(editor, 'Fictitious Alpha Site');
  assert.equal(await editor.getByRole('button', { name: 'Approve exact revision' }).count(), 0);
  assert.equal(await editor.getByRole('button', { name: 'Publish fixture revision' }).count(), 0);
  assert.equal(await editor.getByRole('button', { name: 'Roll back to prior fixture release' }).count(), 0);

  const editorDraft = await editor.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions`,
    { data: { pagePath: '/editor-fixture', pageTitle: 'Editor fixture', metaDescription: '', headline: '', summary: 'Editor-created fixture revision' } },
  );
  assert.equal(editorDraft.status(), 201);
  const editorRevision = (await editorDraft.json()).revision;
  const editorPreview = await editor.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${editorRevision.id}/fixture-preview`,
  );
  assert.equal(editorPreview.status(), 200);
  const deniedApproval = await editor.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${editorRevision.id}/fixture-approve`,
  );
  assert.equal(deniedApproval.status(), 403);
  const deniedPublish = await editor.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${editorRevision.id}/fixture-publish`,
    { data: { simulateFailure: false } },
  );
  assert.equal(deniedPublish.status(), 403);
  const crossBusiness = await editor.request.get(
    `${baseUrl}/api/businesses/demo-beta/websites/demo-beta-main/publication`,
  );
  assert.equal(crossBusiness.status(), 403);
  const wrongRepository = await admin.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-secondary/revisions/${revisionB.id}/fixture-preview`,
  );
  assert.equal(wrongRepository.status(), 404);
  await editorContext.close();

  const ownerContext = await browser.newContext({ extraHTTPHeaders: { 'x-webxni-test-user-id': 'fixture-github-owner' } });
  const owner = await ownerContext.newPage();
  const ownerApproval = await owner.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${editorRevision.id}/fixture-approve`,
  );
  assert.equal(ownerApproval.status(), 200);
  const ownerControlledFailure = await owner.request.post(
    `${baseUrl}/api/businesses/demo-alpha/websites/demo-alpha-main/revisions/${editorRevision.id}/fixture-publish`,
    { data: { simulateFailure: true } },
  );
  assert.equal(ownerControlledFailure.status(), 200);
  assert.equal((await ownerControlledFailure.json()).currentRelease.revisionId, revisionB.id);
  await ownerContext.close();

  await admin.getByRole('button', { name: 'Roll back to prior fixture release' }).click();
  await admin.getByText('Rollback recorded. The prior good fixture release is active again.', { exact: true }).waitFor();
  data = await publicationData(admin);
  assert.equal(data.currentRelease.fixtureCommitSha, 'fixture-baseline-good');
  const auditActions = new Set(data.audit.map((event) => event.action));
  assert.ok(auditActions.has('github_fixture.approval'));
  assert.ok(auditActions.has('github_fixture.publication_failed'));
  assert.ok(auditActions.has('github_fixture.publication'));
  assert.ok(auditActions.has('github_fixture.rollback'));
  await admin.screenshot({ path: 'artifacts/publication-preview-rollback.png', fullPage: true });

  process.stdout.write(JSON.stringify({
    ok: true,
    persistedAfterReload: true,
    exactApprovalRequired: true,
    staleApprovalDenied: true,
    controlledFailurePreservedRelease: true,
    publicationAndRollbackAudited: true,
    ownerApprover: true,
    editorReadOnlyForApproval: true,
    businessAndRepositoryIsolation: true,
    remoteOperations: false,
  }) + '\n');
} finally {
  await browser.close();
}
