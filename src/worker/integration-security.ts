import { evaluateDanielsReadOnlyOperation } from './integration-readiness';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function base64Url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function digest(value: string) {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

function sameStrings(left: readonly string[], right: readonly string[]) {
  const a = [...left].sort();
  const b = [...right].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function fail(message: string): never {
  throw new Error(message);
}

export class SensitiveValue {
  readonly #value: string;

  constructor(value: string) {
    if (!value) fail('Sensitive configuration is missing');
    this.#value = value;
  }

  use<T>(consumer: (value: string) => T): T {
    return consumer(this.#value);
  }

  toJSON() { return '[REDACTED]'; }
  toString() { return '[REDACTED]'; }
}

export interface RandomSource {
  bytes(length: number): Uint8Array;
}

export const secureRandom: RandomSource = {
  bytes(length) {
    return crypto.getRandomValues(new Uint8Array(length));
  },
};

export interface ReplayStore {
  claim(key: string, expiresAt: number, now: number): Promise<boolean>;
}

export class MemoryReplayStore implements ReplayStore {
  readonly #claims = new Map<string, number>();

  async claim(key: string, expiresAt: number, now: number) {
    for (const [candidate, expiry] of this.#claims) if (expiry <= now) this.#claims.delete(candidate);
    if (this.#claims.has(key)) return false;
    this.#claims.set(key, expiresAt);
    return true;
  }
}

export type GitHubPreviewConfig = {
  appEnv: 'test' | 'development' | 'production';
  environment: 'preview' | 'production';
  appId?: string;
  privateKey?: SensitiveValue;
  installationId?: string;
  installationOwner: string;
  repositoryId: number;
  repository: string;
};

export interface GitHubJwtSigner {
  sign(input: { appId: string; privateKey: SensitiveValue; issuedAt: number; expiresAt: number }): Promise<SensitiveValue>;
}

export type GitHubInstallationExchangeResponse = {
  token: string;
  expiresAt: number;
  installationId: string;
  installationOwner: string;
  repositorySelection: 'selected' | 'all';
  repositories: Array<{ id: number; fullName: string }>;
  permissions: Record<string, string>;
};

export interface GitHubInstallationProvider {
  exchange(input: {
    appJwt: string;
    installationId: string;
    repositoryIds: number[];
    permissions: { metadata: 'read'; contents: 'read' };
  }): Promise<GitHubInstallationExchangeResponse>;
}

export type GitHubReadOnlySession = {
  token: SensitiveValue;
  installationId: string;
  repositoryId: number;
  repository: string;
  permissions: { metadata: 'read'; contents: 'read' };
  expiresAt: number;
};

function assertFixturePreview(environment: string, appEnv: string) {
  if (environment !== 'preview' || appEnv !== 'test') {
    fail('Fixture integration is available only in an isolated preview test environment');
  }
}

export async function exchangeGitHubPreviewInstallationToken(input: {
  config: GitHubPreviewConfig;
  signer: GitHubJwtSigner;
  provider: GitHubInstallationProvider;
  replay: ReplayStore;
  exchangeNonce: string;
  now: number;
}): Promise<GitHubReadOnlySession> {
  const { config, now } = input;
  assertFixturePreview(config.environment, config.appEnv);
  if (!config.appId || !config.privateKey || !config.installationId) fail('GitHub preview configuration is incomplete');
  if (config.installationOwner !== 'marvinesu' || config.repository !== 'marvinesu/daniellock-key') {
    fail('GitHub installation is outside the Daniel’s preview allowlist');
  }
  if (!input.exchangeNonce || input.exchangeNonce.length < 16) fail('GitHub exchange nonce is invalid');
  if (!await input.replay.claim(`github:${input.exchangeNonce}`, now + 5 * 60_000, now)) {
    fail('GitHub installation-token exchange was already attempted');
  }

  const appJwt = await input.signer.sign({
    appId: config.appId,
    privateKey: config.privateKey,
    issuedAt: now - 30_000,
    expiresAt: now + 5 * 60_000,
  });
  const response = await appJwt.use((jwt) => input.provider.exchange({
    appJwt: jwt,
    installationId: config.installationId!,
    repositoryIds: [config.repositoryId],
    permissions: { metadata: 'read', contents: 'read' },
  }));

  if (response.installationId !== config.installationId || response.installationOwner !== config.installationOwner) {
    fail('GitHub installation identity did not match the preview allowlist');
  }
  if (response.repositorySelection !== 'selected') fail('GitHub installation must not have all-repository access');
  if (response.repositories.length !== 1
    || response.repositories[0]?.id !== config.repositoryId
    || response.repositories[0]?.fullName !== config.repository) {
    fail('GitHub installation repository list did not match the preview allowlist');
  }
  const permissionEntries = Object.entries(response.permissions).sort(([a], [b]) => a.localeCompare(b));
  if (JSON.stringify(permissionEntries) !== JSON.stringify([['contents', 'read'], ['metadata', 'read']])) {
    fail('GitHub installation permissions are not the exact read-only minimum');
  }
  if (response.expiresAt <= now || response.expiresAt > now + 60 * 60_000) {
    fail('GitHub installation token expiry is outside the allowed window');
  }

  return {
    token: new SensitiveValue(response.token),
    installationId: response.installationId,
    repositoryId: config.repositoryId,
    repository: config.repository,
    permissions: { metadata: 'read', contents: 'read' },
    expiresAt: response.expiresAt,
  };
}

export function authorizeGitHubSessionRequest(session: GitHubReadOnlySession, input: {
  method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  repository: string;
  resource: 'metadata' | 'contents' | 'pull_requests' | 'deployments';
  now: number;
}) {
  if (session.expiresAt <= input.now) return { allowed: false, reason: 'Installation token session expired.' };
  return evaluateDanielsReadOnlyOperation({
    provider: 'github', method: input.method, repository: input.repository, resource: input.resource,
  });
}

export type GooglePreviewConfig = {
  appEnv: 'test' | 'development' | 'production';
  environment: 'preview' | 'production';
  clientId?: string;
  clientSecret?: SensitiveValue;
  authorizationEndpoint: string;
  redirectUri: string;
  businessId: string;
  websiteId: string;
  encryptionKey?: Uint8Array;
  encryptionKeyVersion: string;
};

export type PendingGoogleAuthorization = {
  stateDigest: string;
  codeVerifier: SensitiveValue;
  businessId: string;
  websiteId: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
};

export interface PendingGoogleAuthorizationStore {
  put(value: PendingGoogleAuthorization): Promise<void>;
  consume(stateDigest: string, now: number): Promise<PendingGoogleAuthorization | null>;
}

export class MemoryPendingGoogleAuthorizationStore implements PendingGoogleAuthorizationStore {
  readonly #entries = new Map<string, PendingGoogleAuthorization>();

  async put(value: PendingGoogleAuthorization) {
    if (this.#entries.has(value.stateDigest)) fail('OAuth state collision');
    this.#entries.set(value.stateDigest, value);
  }

  async consume(stateDigest: string, now: number) {
    const value = this.#entries.get(stateDigest) ?? null;
    this.#entries.delete(stateDigest);
    if (!value || value.expiresAt <= now) return null;
    return value;
  }
}

export type GoogleTokenExchangeResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  scopes: string[];
};

export interface GoogleOAuthProvider {
  exchange(input: {
    code: string;
    codeVerifier: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): Promise<GoogleTokenExchangeResponse>;
}

export type EncryptedRefreshTokenRecord = {
  id: string;
  businessId: string;
  websiteId: string;
  provider: 'google';
  environment: 'preview';
  keyVersion: string;
  iv: string;
  ciphertext: string;
  scopes: string[];
  createdAt: number;
};

export interface EncryptedRefreshTokenStore {
  save(record: EncryptedRefreshTokenRecord): Promise<void>;
}

export class MemoryEncryptedRefreshTokenStore implements EncryptedRefreshTokenStore {
  readonly #records = new Map<string, EncryptedRefreshTokenRecord>();

  async save(record: EncryptedRefreshTokenRecord) {
    if (this.#records.has(record.id)) fail('Encrypted refresh-token record already exists');
    this.#records.set(record.id, structuredClone(record));
  }

  records() { return [...this.#records.values()].map((record) => structuredClone(record)); }
}

const googleScopes = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly',
] as const;

function assertGooglePreviewConfig(config: GooglePreviewConfig) {
  assertFixturePreview(config.environment, config.appEnv);
  if (!config.clientId || !config.clientSecret || !config.encryptionKey) fail('Google preview configuration is incomplete');
  if (config.businessId !== 'daniels' || config.websiteId !== 'daniels-main') {
    fail('Google OAuth configuration is outside the Daniel’s allowlist');
  }
  if (config.authorizationEndpoint !== 'https://accounts.example.test/o/oauth2/v2/auth'
    || config.redirectUri !== 'https://preview.example.test/api/integrations/google/callback') {
    fail('Fixture Google endpoints must remain on example.test');
  }
  if (config.encryptionKey.byteLength !== 32) fail('Refresh-token encryption key must be 256 bits');
}

export async function beginGooglePreviewAuthorization(input: {
  config: GooglePreviewConfig;
  pending: PendingGoogleAuthorizationStore;
  random?: RandomSource;
  now: number;
}) {
  const { config, now } = input;
  assertGooglePreviewConfig(config);
  const random = input.random ?? secureRandom;
  const state = base64Url(random.bytes(32));
  const codeVerifier = base64Url(random.bytes(48));
  const stateDigest = await digest(state);
  const codeChallenge = await digest(codeVerifier);
  const expiresAt = now + 5 * 60_000;
  await input.pending.put({
    stateDigest,
    codeVerifier: new SensitiveValue(codeVerifier),
    businessId: config.businessId,
    websiteId: config.websiteId,
    redirectUri: config.redirectUri,
    createdAt: now,
    expiresAt,
  });
  const authorizationUrl = new URL(config.authorizationEndpoint);
  authorizationUrl.searchParams.set('client_id', config.clientId!);
  authorizationUrl.searchParams.set('redirect_uri', config.redirectUri);
  authorizationUrl.searchParams.set('response_type', 'code');
  authorizationUrl.searchParams.set('scope', googleScopes.join(' '));
  authorizationUrl.searchParams.set('state', state);
  authorizationUrl.searchParams.set('code_challenge', codeChallenge);
  authorizationUrl.searchParams.set('code_challenge_method', 'S256');
  authorizationUrl.searchParams.set('access_type', 'offline');
  authorizationUrl.searchParams.set('prompt', 'consent');
  return { authorizationUrl: authorizationUrl.toString(), state, codeChallenge, expiresAt };
}

async function encryptRefreshToken(input: {
  token: string;
  key: Uint8Array;
  keyVersion: string;
  businessId: string;
  websiteId: string;
  random: RandomSource;
  now: number;
}) {
  const id = crypto.randomUUID();
  const iv = input.random.bytes(12);
  const aad = encoder.encode(`webxni|preview|google|${input.businessId}|${input.websiteId}|${input.keyVersion}`);
  const key = await crypto.subtle.importKey('raw', arrayBuffer(input.key), { name: 'AES-GCM' }, false, ['encrypt']);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: arrayBuffer(iv), additionalData: arrayBuffer(aad) },
    key,
    arrayBuffer(encoder.encode(input.token)),
  );
  return {
    id,
    businessId: input.businessId,
    websiteId: input.websiteId,
    provider: 'google' as const,
    environment: 'preview' as const,
    keyVersion: input.keyVersion,
    iv: base64Url(iv),
    ciphertext: base64Url(new Uint8Array(encrypted)),
    scopes: [...googleScopes],
    createdAt: input.now,
  };
}

export async function handleGooglePreviewCallback(input: {
  config: GooglePreviewConfig;
  pending: PendingGoogleAuthorizationStore;
  provider: GoogleOAuthProvider;
  tokenStore: EncryptedRefreshTokenStore;
  state: string;
  code: string;
  random?: RandomSource;
  now: number;
}) {
  const { config, now } = input;
  assertGooglePreviewConfig(config);
  if (!input.state || !input.code || input.code.length > 2048) fail('OAuth callback parameters are invalid');
  const stateDigest = await digest(input.state);
  const pending = await input.pending.consume(stateDigest, now);
  if (!pending) fail('OAuth state is invalid, expired or already used');
  if (pending.businessId !== config.businessId || pending.websiteId !== config.websiteId
    || pending.redirectUri !== config.redirectUri || pending.createdAt > now) {
    fail('OAuth state binding did not match the preview configuration');
  }

  const response = await pending.codeVerifier.use((codeVerifier) => config.clientSecret!.use((clientSecret) =>
    input.provider.exchange({
      code: input.code,
      codeVerifier,
      clientId: config.clientId!,
      clientSecret,
      redirectUri: config.redirectUri,
    })));
  if (response.tokenType !== 'Bearer' || response.expiresInSeconds <= 0 || response.expiresInSeconds > 3600) {
    fail('OAuth token response expiry or type is invalid');
  }
  if (!sameStrings(response.scopes, googleScopes)) fail('OAuth response did not grant the exact read-only scopes');
  if (!response.refreshToken || !response.accessToken) fail('OAuth token response is incomplete');

  const record = await encryptRefreshToken({
    token: response.refreshToken,
    key: config.encryptionKey!,
    keyVersion: config.encryptionKeyVersion,
    businessId: config.businessId,
    websiteId: config.websiteId,
    random: input.random ?? secureRandom,
    now,
  });
  await input.tokenStore.save(record);
  return {
    connected: true,
    businessId: config.businessId,
    websiteId: config.websiteId,
    scopes: [...googleScopes],
    propertySelection: { searchConsole: null, ga4: null },
    refreshTokenRecordId: record.id,
    automaticActions: false,
  };
}

export async function decryptFixtureRefreshToken(record: EncryptedRefreshTokenRecord, keyBytes: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', arrayBuffer(keyBytes), { name: 'AES-GCM' }, false, ['decrypt']);
  const aad = encoder.encode(`webxni|preview|google|${record.businessId}|${record.websiteId}|${record.keyVersion}`);
  const decrypted = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: arrayBuffer(fromBase64Url(record.iv)), additionalData: arrayBuffer(aad),
  }, key, arrayBuffer(fromBase64Url(record.ciphertext)));
  return decoder.decode(decrypted);
}
