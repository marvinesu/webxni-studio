import { describe, expect, it, vi } from 'vitest';
import {
  authorizeGitHubSessionRequest,
  beginGooglePreviewAuthorization,
  decryptFixtureRefreshToken,
  exchangeGitHubPreviewInstallationToken,
  handleGooglePreviewCallback,
  MemoryEncryptedRefreshTokenStore,
  MemoryPendingGoogleAuthorizationStore,
  MemoryReplayStore,
  SensitiveValue,
  type GitHubInstallationExchangeResponse,
  type GitHubInstallationProvider,
  type GitHubJwtSigner,
  type GitHubPreviewConfig,
  type GoogleOAuthProvider,
  type GooglePreviewConfig,
  type GoogleTokenExchangeResponse,
  type RandomSource,
} from '../src/worker/integration-security';

const now = Date.UTC(2026, 11, 13, 7, 0, 0);

function deterministicRandom(seed = 7): RandomSource {
  let cursor = seed;
  return { bytes(length) { return Uint8Array.from({ length }, () => (cursor++ % 251) + 1); } };
}

function githubConfig(overrides: Partial<GitHubPreviewConfig> = {}): GitHubPreviewConfig {
  return {
    appEnv: 'test', environment: 'preview', appId: 'fixture-app-1001',
    privateKey: new SensitiveValue('fixture-private-key-not-real'),
    installationId: 'fixture-installation-2002', installationOwner: 'marvinesu',
    repositoryId: 3003, repository: 'marvinesu/daniellock-key', ...overrides,
  };
}

function githubMocks(overrides: Partial<Awaited<ReturnType<GitHubInstallationProvider['exchange']>>> = {}) {
  const signer: GitHubJwtSigner = { sign: vi.fn(async () => new SensitiveValue('fixture-app-jwt')) };
  const provider: GitHubInstallationProvider = {
    exchange: vi.fn(async () => {
      const response: GitHubInstallationExchangeResponse = {
        token: 'fixture-installation-token', expiresAt: now + 45 * 60_000,
        installationId: 'fixture-installation-2002', installationOwner: 'marvinesu',
        repositorySelection: 'selected', repositories: [{ id: 3003, fullName: 'marvinesu/daniellock-key' }],
        permissions: { metadata: 'read', contents: 'read' }, ...overrides,
      };
      return response;
    }),
  };
  return { signer, provider };
}

function googleConfig(overrides: Partial<GooglePreviewConfig> = {}): GooglePreviewConfig {
  return {
    appEnv: 'test', environment: 'preview', clientId: 'fixture-google-client',
    clientSecret: new SensitiveValue('fixture-google-client-secret'),
    authorizationEndpoint: 'https://accounts.example.test/o/oauth2/v2/auth',
    redirectUri: 'https://preview.example.test/api/integrations/google/callback',
    businessId: 'daniels', websiteId: 'daniels-main',
    encryptionKey: Uint8Array.from({ length: 32 }, (_, index) => index + 1),
    encryptionKeyVersion: 'fixture-v1', ...overrides,
  };
}

function googleProvider(overrides: Partial<Awaited<ReturnType<GoogleOAuthProvider['exchange']>>> = {}): GoogleOAuthProvider {
  return {
    exchange: vi.fn(async () => {
      const response: GoogleTokenExchangeResponse = {
        accessToken: 'fixture-access-token', refreshToken: 'fixture-refresh-token', tokenType: 'Bearer',
        expiresInSeconds: 3600,
        scopes: [
          'https://www.googleapis.com/auth/webmasters.readonly',
          'https://www.googleapis.com/auth/analytics.readonly',
        ],
        ...overrides,
      };
      return response;
    }),
  };
}

describe('preview-only integration security', () => {
  it('exchanges a scoped GitHub installation token and redacts it from serialization', async () => {
    const { signer, provider } = githubMocks();
    const session = await exchangeGitHubPreviewInstallationToken({
      config: githubConfig(), signer, provider, replay: new MemoryReplayStore(),
      exchangeNonce: 'fixture-exchange-nonce-0001', now,
    });
    expect(session).toMatchObject({
      installationId: 'fixture-installation-2002', repositoryId: 3003,
      repository: 'marvinesu/daniellock-key', permissions: { metadata: 'read', contents: 'read' },
    });
    expect(JSON.stringify(session)).not.toContain('fixture-installation-token');
    expect(JSON.stringify(session)).toContain('[REDACTED]');
    expect(signer.sign).toHaveBeenCalledOnce();
    expect(provider.exchange).toHaveBeenCalledOnce();
  });

  it('rejects missing configuration, production use and a replayed exchange', async () => {
    const { signer, provider } = githubMocks();
    await expect(exchangeGitHubPreviewInstallationToken({
      config: githubConfig({ appId: undefined }), signer, provider, replay: new MemoryReplayStore(),
      exchangeNonce: 'fixture-exchange-nonce-0002', now,
    })).rejects.toThrow(/configuration is incomplete/);
    await expect(exchangeGitHubPreviewInstallationToken({
      config: githubConfig({ appEnv: 'production', environment: 'production' }), signer, provider,
      replay: new MemoryReplayStore(), exchangeNonce: 'fixture-exchange-nonce-0003', now,
    })).rejects.toThrow(/isolated preview test/);

    const replay = new MemoryReplayStore();
    await exchangeGitHubPreviewInstallationToken({
      config: githubConfig(), signer, provider, replay, exchangeNonce: 'fixture-replay-nonce-0004', now,
    });
    await expect(exchangeGitHubPreviewInstallationToken({
      config: githubConfig(), signer, provider, replay, exchangeNonce: 'fixture-replay-nonce-0004', now,
    })).rejects.toThrow(/already attempted/);
  });

  it('rejects org-wide, cross-repository, elevated-permission and long-lived GitHub responses', async () => {
    const deniedResponses: Array<Partial<GitHubInstallationExchangeResponse>> = [
      { repositorySelection: 'all' as const },
      { repositories: [{ id: 9999, fullName: 'example/other' }] },
      { permissions: { metadata: 'read', contents: 'write' } },
      { permissions: { metadata: 'read', contents: 'read', deployments: 'read' } },
      { expiresAt: now + 61 * 60_000 },
    ];
    for (const response of deniedResponses) {
      const { signer, provider } = githubMocks(response);
      await expect(exchangeGitHubPreviewInstallationToken({
        config: githubConfig(), signer, provider, replay: new MemoryReplayStore(),
        exchangeNonce: `fixture-denied-${JSON.stringify(response).padEnd(20, '0')}`, now,
      })).rejects.toThrow();
    }
  });

  it('denies GitHub writes and unrelated reads before any provider operation', async () => {
    const { signer, provider } = githubMocks();
    const session = await exchangeGitHubPreviewInstallationToken({
      config: githubConfig(), signer, provider, replay: new MemoryReplayStore(),
      exchangeNonce: 'fixture-exchange-nonce-0005', now,
    });
    expect(authorizeGitHubSessionRequest(session, {
      method: 'GET', repository: 'marvinesu/daniellock-key', resource: 'contents', now,
    }).allowed).toBe(true);
    expect(authorizeGitHubSessionRequest(session, {
      method: 'PUT', repository: 'marvinesu/daniellock-key', resource: 'contents', now,
    }).allowed).toBe(false);
    expect(authorizeGitHubSessionRequest(session, {
      method: 'GET', repository: 'marvinesu/724locksmith', resource: 'metadata', now,
    }).allowed).toBe(false);
    expect(authorizeGitHubSessionRequest(session, {
      method: 'GET', repository: 'marvinesu/daniellock-key', resource: 'metadata', now: session.expiresAt,
    }).allowed).toBe(false);
    expect(provider.exchange).toHaveBeenCalledOnce();
  });

  it('creates a five-minute Google state with PKCE S256 and exact scopes', async () => {
    const pending = new MemoryPendingGoogleAuthorizationStore();
    const flow = await beginGooglePreviewAuthorization({
      config: googleConfig(), pending, random: deterministicRandom(), now,
    });
    const url = new URL(flow.authorizationUrl);
    expect(url.origin).toBe('https://accounts.example.test');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(flow.state);
    expect(url.searchParams.get('scope')?.split(' ').sort()).toEqual([
      'https://www.googleapis.com/auth/analytics.readonly',
      'https://www.googleapis.com/auth/webmasters.readonly',
    ]);
    expect(flow.expiresAt - now).toBe(5 * 60_000);
    expect(flow.codeChallenge).not.toBe(flow.state);
  });

  it('validates the callback and stores only an AES-GCM encrypted refresh token', async () => {
    const config = googleConfig();
    const pending = new MemoryPendingGoogleAuthorizationStore();
    const tokenStore = new MemoryEncryptedRefreshTokenStore();
    const flow = await beginGooglePreviewAuthorization({ config, pending, random: deterministicRandom(11), now });
    const result = await handleGooglePreviewCallback({
      config, pending, provider: googleProvider(), tokenStore,
      state: flow.state, code: 'fixture-authorization-code', random: deterministicRandom(41), now: now + 30_000,
    });
    expect(result).toMatchObject({
      connected: true, businessId: 'daniels', websiteId: 'daniels-main',
      propertySelection: { searchConsole: null, ga4: null }, automaticActions: false,
    });
    const [record] = tokenStore.records();
    expect(record).toBeDefined();
    const serialized = JSON.stringify({ result, record });
    expect(serialized).not.toContain('fixture-refresh-token');
    expect(serialized).not.toContain('fixture-access-token');
    expect(record.ciphertext).not.toBe('fixture-refresh-token');
    await expect(decryptFixtureRefreshToken(record, config.encryptionKey!)).resolves.toBe('fixture-refresh-token');
  });

  it('rejects invalid, expired and replayed OAuth state before token storage', async () => {
    const config = googleConfig();
    const pending = new MemoryPendingGoogleAuthorizationStore();
    const tokenStore = new MemoryEncryptedRefreshTokenStore();
    const provider = googleProvider();
    const flow = await beginGooglePreviewAuthorization({ config, pending, random: deterministicRandom(21), now });
    await expect(handleGooglePreviewCallback({
      config, pending, provider, tokenStore, state: 'wrong-state', code: 'fixture-code', now: now + 1_000,
    })).rejects.toThrow(/state is invalid/);
    expect(provider.exchange).not.toHaveBeenCalled();

    await handleGooglePreviewCallback({
      config, pending, provider, tokenStore, state: flow.state, code: 'fixture-code',
      random: deterministicRandom(51), now: now + 2_000,
    });
    await expect(handleGooglePreviewCallback({
      config, pending, provider, tokenStore, state: flow.state, code: 'fixture-code', now: now + 3_000,
    })).rejects.toThrow(/already used/);
    expect(provider.exchange).toHaveBeenCalledOnce();

    const expiredPending = new MemoryPendingGoogleAuthorizationStore();
    const expired = await beginGooglePreviewAuthorization({ config, pending: expiredPending, random: deterministicRandom(31), now });
    await expect(handleGooglePreviewCallback({
      config, pending: expiredPending, provider: googleProvider(), tokenStore: new MemoryEncryptedRefreshTokenStore(),
      state: expired.state, code: 'fixture-code', now: expired.expiresAt,
    })).rejects.toThrow(/expired/);
  });

  it('rejects excessive scopes, missing encryption and production Google configuration', async () => {
    const config = googleConfig();
    const pending = new MemoryPendingGoogleAuthorizationStore();
    const tokenStore = new MemoryEncryptedRefreshTokenStore();
    const flow = await beginGooglePreviewAuthorization({ config, pending, random: deterministicRandom(61), now });
    await expect(handleGooglePreviewCallback({
      config, pending,
      provider: googleProvider({ scopes: [
        'https://www.googleapis.com/auth/webmasters.readonly',
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/drive',
      ] }),
      tokenStore, state: flow.state, code: 'fixture-code', now: now + 1_000,
    })).rejects.toThrow(/exact read-only scopes/);
    expect(tokenStore.records()).toHaveLength(0);

    await expect(beginGooglePreviewAuthorization({
      config: googleConfig({ encryptionKey: undefined }), pending: new MemoryPendingGoogleAuthorizationStore(), now,
    })).rejects.toThrow(/configuration is incomplete/);
    await expect(beginGooglePreviewAuthorization({
      config: googleConfig({ appEnv: 'production', environment: 'production' }),
      pending: new MemoryPendingGoogleAuthorizationStore(), now,
    })).rejects.toThrow(/isolated preview test/);
    await expect(beginGooglePreviewAuthorization({
      config: googleConfig({ authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth' }),
      pending: new MemoryPendingGoogleAuthorizationStore(), now,
    })).rejects.toThrow(/example\.test/);
    await expect(beginGooglePreviewAuthorization({
      config: googleConfig({ redirectUri: 'https://studio.webxni.com/api/integrations/google/callback' }),
      pending: new MemoryPendingGoogleAuthorizationStore(), now,
    })).rejects.toThrow(/example\.test/);
  });

  it('binds ciphertext to Daniel’s preview context and detects tampering', async () => {
    const config = googleConfig();
    const pending = new MemoryPendingGoogleAuthorizationStore();
    const tokenStore = new MemoryEncryptedRefreshTokenStore();
    const flow = await beginGooglePreviewAuthorization({ config, pending, random: deterministicRandom(71), now });
    await handleGooglePreviewCallback({
      config, pending, provider: googleProvider(), tokenStore, state: flow.state, code: 'fixture-code',
      random: deterministicRandom(81), now: now + 1_000,
    });
    const [record] = tokenStore.records();
    await expect(decryptFixtureRefreshToken({ ...record, websiteId: 'caliview-main' }, config.encryptionKey!)).rejects.toThrow();
    const tampered = `${record.ciphertext.slice(0, -2)}aa`;
    await expect(decryptFixtureRefreshToken({ ...record, ciphertext: tampered }, config.encryptionKey!)).rejects.toThrow();
  });
});
