import { describe, expect, it } from 'vitest';
import {
  createDanielsReadOnlyMockSnapshot,
  danielsReadOnlyContract,
  evaluateDanielsReadOnlyOperation,
} from '../src/worker/integration-readiness';

describe('Daniel’s read-only integration contract', () => {
  it('limits the GitHub App to Daniel’s metadata and contents reads', () => {
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'github', method: 'GET', repository: 'marvinesu/daniellock-key', resource: 'metadata',
    }).allowed).toBe(true);
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'github', method: 'GET', repository: 'marvinesu/daniellock-key', resource: 'contents',
    }).allowed).toBe(true);
    expect(danielsReadOnlyContract.github.repositoryPermissions).toEqual({ metadata: 'read', contents: 'read' });
    expect(danielsReadOnlyContract.github.webhook.events).toEqual([]);
  });

  it('denies GitHub writes, deployment access and other repositories', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      expect(evaluateDanielsReadOnlyOperation({
        provider: 'github', method, repository: 'marvinesu/daniellock-key', resource: 'contents',
      }).allowed).toBe(false);
    }
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'github', method: 'GET', repository: 'marvinesu/daniellock-key', resource: 'deployments',
    }).allowed).toBe(false);
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'github', method: 'GET', repository: 'marvinesu/724locksmith', resource: 'metadata',
    }).allowed).toBe(false);
  });

  it('uses only the two minimum Google reporting scopes', () => {
    expect(danielsReadOnlyContract.google.scopes).toEqual([
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
    ]);
    expect(danielsReadOnlyContract.google.searchConsoleProperty).toBeNull();
    expect(danielsReadOnlyContract.google.ga4Property).toBeNull();
  });

  it('denies Google credential reads and cross-website access', () => {
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'search_console', method: 'POST', websiteId: 'daniels-main', resource: 'report',
    }).allowed).toBe(true);
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'ga4', method: 'POST', websiteId: 'daniels-main', resource: 'properties',
    }).allowed).toBe(false);
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      expect(evaluateDanielsReadOnlyOperation({
        provider: 'ga4', method, websiteId: 'daniels-main', resource: 'report',
      }).allowed).toBe(false);
    }
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'ga4', method: 'GET', websiteId: 'daniels-main', resource: 'credentials',
    }).allowed).toBe(false);
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'ga4', method: 'GET', websiteId: 'caliview-main', resource: 'report',
    }).allowed).toBe(false);
  });

  it('keeps the monitoring agent read-only and proposal-only', () => {
    for (const tool of danielsReadOnlyContract.agent.allowedTools) {
      expect(evaluateDanielsReadOnlyOperation({ provider: 'agent', method: 'RUN', businessId: 'daniels', tool }).allowed).toBe(true);
    }
    for (const tool of danielsReadOnlyContract.agent.deniedCapabilities) {
      expect(evaluateDanielsReadOnlyOperation({ provider: 'agent', method: 'RUN', businessId: 'daniels', tool }).allowed).toBe(false);
    }
    expect(evaluateDanielsReadOnlyOperation({
      provider: 'agent', method: 'RUN', businessId: 'caliview', tool: 'read_reporting_summary',
    }).allowed).toBe(false);
  });

  it('returns minimized fixture responses without credentials or personal data', () => {
    const snapshot = createDanielsReadOnlyMockSnapshot();
    const serialized = JSON.stringify(snapshot);
    expect(snapshot.github.writesAllowed).toBe(false);
    expect(snapshot.searchConsole.queryRowsStored).toBe(false);
    expect(snapshot.ga4.userLevelRowsStored).toBe(false);
    expect(snapshot.agent.externalActions).toBe(false);
    expect(serialized).not.toMatch(/access[_-]?token|refresh[_-]?token|private[_-]?key|client[_-]?secret|email|phone/i);
  });

});
