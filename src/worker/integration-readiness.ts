export type IntegrationHttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type IntegrationOperation =
  | { provider: 'github'; method: IntegrationHttpMethod; repository: string; resource: 'metadata' | 'contents' | 'pull_requests' | 'deployments' }
  | { provider: 'search_console' | 'ga4'; method: IntegrationHttpMethod; websiteId: string; resource: 'properties' | 'report' | 'credentials' }
  | { provider: 'agent'; method: 'RUN'; businessId: string; tool: string };

export type IntegrationDecision = { allowed: boolean; reason: string };

export const danielsReadOnlyContract = {
  businessId: 'daniels',
  websiteId: 'daniels-main',
  environment: 'preview',
  github: {
    installationOwner: 'marvinesu',
    repository: 'marvinesu/daniellock-key',
    repositorySelection: 'only_selected_repositories',
    repositoryPermissions: { metadata: 'read', contents: 'read' },
    accountPermissions: {},
    webhook: {
      active: false,
      events: [] as string[],
      reason: 'Initial verification uses explicit GET requests; no webhook event is required.',
    },
    previewSecretReferences: ['GITHUB_APP_ID_PREVIEW', 'GITHUB_APP_PRIVATE_KEY_PREVIEW'],
    productionEnabled: false,
  },
  google: {
    scopes: [
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
    ],
    searchConsoleProperty: null,
    ga4Property: null,
    previewSecretReferences: ['GOOGLE_OAUTH_CLIENT_ID_PREVIEW', 'GOOGLE_OAUTH_CLIENT_SECRET_PREVIEW'],
    productionEnabled: false,
  },
  agent: {
    mode: 'proposal_only',
    allowedTools: ['read_public_site_health', 'read_reporting_summary', 'propose_recommendation'],
    deniedCapabilities: ['write_content', 'publish', 'deploy', 'rollback', 'read_secrets', 'shell', 'browser', 'send_message'],
    externalActions: false,
    maximumReportingWindowDays: 90,
  },
} as const;

const allowedAgentTools = new Set<string>(danielsReadOnlyContract.agent.allowedTools);

export function evaluateDanielsReadOnlyOperation(operation: IntegrationOperation): IntegrationDecision {
  if (operation.provider === 'github') {
    if (operation.repository !== danielsReadOnlyContract.github.repository) {
      return { allowed: false, reason: 'Repository is outside the Daniel’s preview installation scope.' };
    }
    if (operation.method !== 'GET' && operation.method !== 'HEAD') {
      return { allowed: false, reason: 'The preview GitHub App contract permits read methods only.' };
    }
    if (operation.resource !== 'metadata' && operation.resource !== 'contents') {
      return { allowed: false, reason: 'The GitHub App has no permission for pull requests or deployments.' };
    }
    return { allowed: true, reason: 'Read is limited to repository metadata or contents for Daniel’s.' };
  }

  if (operation.provider === 'search_console' || operation.provider === 'ga4') {
    if (operation.websiteId !== danielsReadOnlyContract.websiteId) {
      return { allowed: false, reason: 'Google property reads must map to the selected Daniel’s website.' };
    }
    if (operation.resource === 'credentials') {
      return { allowed: false, reason: 'Credentials and refresh tokens are never readable by Studio clients or agents.' };
    }
    const readRequest = operation.method === 'GET' || operation.method === 'HEAD'
      || (operation.method === 'POST' && operation.resource === 'report');
    if (!readRequest) {
      return { allowed: false, reason: 'The Google contract allows GET/HEAD reads and POST report queries only.' };
    }
    return { allowed: true, reason: 'Read is limited to property discovery and reporting for Daniel’s.' };
  }

  if (operation.provider === 'agent') {
    if (operation.businessId !== danielsReadOnlyContract.businessId) {
      return { allowed: false, reason: 'Agent execution context is outside the Daniel’s account.' };
    }
    if (!allowedAgentTools.has(operation.tool)) {
      return { allowed: false, reason: 'Tool is not present in the proposal-only monitoring allowlist.' };
    }
    return { allowed: true, reason: 'Agent may read minimized evidence or create a local recommendation proposal.' };
  }
  return { allowed: false, reason: 'Unknown integration operation.' };
}

export function createDanielsReadOnlyMockSnapshot() {
  return {
    dataLabel: 'Isolated fixture — no provider account or credential used',
    github: {
      state: 'fixture_readable',
      repository: danielsReadOnlyContract.github.repository,
      defaultBranch: 'main',
      installationScope: 'selected_repository_only',
      writesAllowed: false,
    },
    searchConsole: {
      state: 'fixture_readable',
      websiteId: danielsReadOnlyContract.websiteId,
      property: 'sc-domain:daniels.example.test',
      period: '28d',
      metrics: { clicks: 0, impressions: 0, ctr: 0, averagePosition: null },
      queryRowsStored: false,
    },
    ga4: {
      state: 'fixture_readable',
      websiteId: danielsReadOnlyContract.websiteId,
      property: 'properties/000000000',
      period: '28d',
      metrics: { activeUsers: 0, sessions: 0, eventCount: 0, keyEvents: 0 },
      userLevelRowsStored: false,
    },
    agent: {
      mode: 'proposal_only',
      recommendation: 'Verify the real property mappings after owner authorization.',
      evidence: ['Fixture provider states only; no ranking, traffic or conversion claim is available.'],
      externalActions: false,
    },
  } as const;
}
