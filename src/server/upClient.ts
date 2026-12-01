import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const UP_MCP_URL = 'https://mcp.up.com.au/mcp';

export interface OAuthTokenRecord {
  access_token: string;
  token_type?: string;
  refresh_token?: string;
  expiry?: string;
  expires_in?: number;
}

export interface OAuthServerEntry {
  client_id?: string;
  client_secret?: string;
  token: OAuthTokenRecord;
  token_url?: string;
  auth_style?: number;
}

export interface RawUpMoney {
  currencyCode: string;
  value: string;
  valueInBaseUnits: number;
}

export interface RawUpAccount {
  id: string;
  type: string;
  attributes: {
    displayName: string;
    accountType: string;
    accountSubtype?: string | null;
    ownershipType: string;
    balance: RawUpMoney;
    createdAt: string;
  };
  relationships?: {
    saver?: { data: { type: string; id: string } | null };
  };
}

export interface RawUpSaver {
  id: string;
  type: string;
  attributes: {
    saverType: string;
    ownershipType: string;
    balance: RawUpMoney;
    createdAt: string;
    saverInfo?: {
      name?: string;
      goalAmount?: RawUpMoney | null;
      goalDate?: string | null;
      amountToReachGoal?: RawUpMoney | null;
      locked?: boolean;
      roundUpsEnabled?: boolean;
      autoTransferEnabled?: boolean;
    } | null;
    essentialsInfo?: Record<string, unknown> | null;
  };
  relationships?: {
    account?: { data: { type: string; id: string } | null };
  };
}

export interface RawUpCategory {
  id: string;
  type: string;
  attributes: {
    name: string;
  };
  relationships?: {
    parent?: { data: { id: string; type: string } | null };
    children?: { data: Array<{ id: string; type: string }> };
  };
}

export interface RawUpTransaction {
  id: string;
  type: string;
  attributes: {
    status: string;
    rawText: string | null;
    description: string;
    message: string | null;
    isCategorizable: boolean;
    amount: RawUpMoney;
    settledAt: string | null;
    createdAt: string;
    transactionType: string | null;
    deepLinkURL?: string | null;
  };
  relationships?: {
    account?: { data: { id: string; type: string } | null };
    transferAccount?: { data: { id: string; type: string } | null };
    category?: { data: { id: string; type: string } | null };
    parentCategory?: { data: { id: string; type: string } | null };
    tags?: { data: Array<{ id: string; type: string }> };
  };
}

export interface UpRawDataset {
  fetchedAt: string;
  accounts: RawUpAccount[];
  savers: RawUpSaver[];
  categories: RawUpCategory[];
  transactions: RawUpTransaction[];
  historyStartIso: string;
}

interface PaginatedResponse<T> {
  data: T[];
  pagination?: {
    pageBefore?: string | null;
    pageAfter?: string | null;
  };
}

export interface UpClientOptions {
  tokensFilePath?: string;
  mcpUrl?: string;
  cacheTtlMs?: number;
  historyDays?: number;
  maxPagesPerAccount?: number;
  maxPagesPerSlice?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_HISTORY_DAYS = 370; // ~12 months + buffer for YoY/annual bills
const DEFAULT_MAX_PAGES_PER_SLICE = 10;
const DEFAULT_TX_PAGE_SIZE = 1000;
const DEFAULT_LIST_PAGE_SIZE = 1000;
const REQUEST_TIMEOUT_MS = 30_000;

export class UpAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpAuthError';
  }
}

export class UpMcpClient {
  private readonly tokensFilePath: string;
  private readonly mcpUrl: string;
  private readonly cacheTtlMs: number;
  private readonly historyDays: number;
  private readonly maxPagesPerSlice: number;
  private readonly fetchImpl: typeof fetch;

  private sessionId: string | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private refreshPromise: Promise<OAuthServerEntry> | null = null;
  private memoryTokenEntry: OAuthServerEntry | null = null;
  private cachedDataset: { data: UpRawDataset; expiresAt: number } | null = null;
  private inFlightFetch: Promise<UpRawDataset> | null = null;
  private rpcId = 1;

  constructor(options: UpClientOptions = {}) {
    this.tokensFilePath =
      options.tokensFilePath ||
      process.env.UP_OAUTH_TOKENS_PATH?.trim() ||
      path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_oauth_tokens.json');
    this.mcpUrl = options.mcpUrl || UP_MCP_URL;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.historyDays = options.historyDays ?? DEFAULT_HISTORY_DAYS;
    this.maxPagesPerSlice =
      options.maxPagesPerSlice ?? options.maxPagesPerAccount ?? DEFAULT_MAX_PAGES_PER_SLICE;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async loadOAuthEntryFromDisk(): Promise<OAuthServerEntry | null> {
    try {
      const raw = await fs.readFile(this.tokensFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, OAuthServerEntry>;
      const entry = parsed[this.mcpUrl];
      if (entry && entry.token?.access_token) {
        return entry;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async loadOAuthEntry(): Promise<OAuthServerEntry | null> {
    // Always check disk so tokens rotated by Antigravity's own Up MCP server are picked up immediately
    const diskEntry = await this.loadOAuthEntryFromDisk();
    if (diskEntry) {
      if (
        !this.memoryTokenEntry ||
        diskEntry.token.access_token !== this.memoryTokenEntry.token.access_token ||
        (diskEntry.token.expiry &&
          (!this.memoryTokenEntry.token.expiry ||
            Date.parse(diskEntry.token.expiry) >= Date.parse(this.memoryTokenEntry.token.expiry)))
      ) {
        this.memoryTokenEntry = diskEntry;
      }
      return this.memoryTokenEntry;
    }
    return this.memoryTokenEntry;
  }

  private isExpired(token: OAuthTokenRecord): boolean {
    if (!token.expiry) return false;
    const expiryMs = Date.parse(token.expiry);
    if (!Number.isFinite(expiryMs)) return false;
    // Refresh 60s before actual expiry
    return Date.now() >= expiryMs - 60_000;
  }

  private async refreshAccessToken(entry: OAuthServerEntry, failedAccessToken?: string): Promise<OAuthServerEntry> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const doRefresh = async (): Promise<OAuthServerEntry> => {
      // Re-check disk first: Antigravity may have already rotated the token on disk
      const latestDisk = await this.loadOAuthEntryFromDisk();
      if (
        latestDisk &&
        failedAccessToken &&
        latestDisk.token.access_token !== failedAccessToken &&
        !this.isExpired(latestDisk.token)
      ) {
        this.memoryTokenEntry = latestDisk;
        return latestDisk;
      }

      const sourceEntry = latestDisk ?? entry;
      if (!sourceEntry.token_url || !sourceEntry.token.refresh_token) {
        throw new UpAuthError(
          'Up Bank OAuth token has expired and no refresh_token/token_url is available. Please reconnect Up Bank in Antigravity MCP settings.',
        );
      }

      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: sourceEntry.token.refresh_token,
      });
      if (sourceEntry.client_id) {
        body.set('client_id', sourceEntry.client_id);
      }
      if (sourceEntry.client_secret) {
        body.set('client_secret', sourceEntry.client_secret);
      }

      const res = await this.fetchImpl(sourceEntry.token_url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!res.ok) {
        // One more disk check in case Antigravity raced and rotated the single-use refresh token
        const racedDisk = await this.loadOAuthEntryFromDisk();
        if (
          racedDisk &&
          racedDisk.token.access_token !== sourceEntry.token.access_token &&
          !this.isExpired(racedDisk.token)
        ) {
          this.memoryTokenEntry = racedDisk;
          return racedDisk;
        }
        throw new UpAuthError(
          `Up Bank OAuth token refresh failed (HTTP ${res.status}). Please reconnect Up Bank in Antigravity MCP settings.`,
        );
      }

      const refreshed = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        token_type?: string;
        expires_in?: number;
      };

      if (!refreshed.access_token) {
        throw new UpAuthError('Up Bank OAuth refresh response did not contain a new access token.');
      }

      const expiresIn =
        typeof refreshed.expires_in === 'number' ? refreshed.expires_in : sourceEntry.token.expires_in;
      const expiry =
        typeof expiresIn === 'number' && Number.isFinite(expiresIn)
          ? new Date(Date.now() + expiresIn * 1000).toISOString()
          : sourceEntry.token.expiry;

      const updatedEntry: OAuthServerEntry = {
        ...sourceEntry,
        token: {
          access_token: refreshed.access_token,
          token_type: refreshed.token_type || sourceEntry.token.token_type || 'Bearer',
          refresh_token: refreshed.refresh_token || sourceEntry.token.refresh_token,
          expires_in: expiresIn,
          expiry,
        },
      };

      this.memoryTokenEntry = updatedEntry;
      await this.persistOAuthEntrySafely(updatedEntry);
      return updatedEntry;
    };

    this.refreshPromise = doRefresh();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async persistOAuthEntrySafely(updatedEntry: OAuthServerEntry): Promise<void> {
    try {
      const raw = await fs.readFile(this.tokensFilePath, 'utf8');
      const all = JSON.parse(raw) as Record<string, OAuthServerEntry>;
      all[this.mcpUrl] = updatedEntry;
      const tmpPath = `${this.tokensFilePath}.up-dashboard.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(all, null, 2), { encoding: 'utf8', mode: 0o600 });
      await fs.rename(tmpPath, this.tokensFilePath);
    } catch {
      // Non-fatal: keep refreshed token in memory for this server session without corrupting file
    }
  }

  private async getBearerToken(
    forceRefresh = false,
    failedAccessToken?: string,
  ): Promise<{ token: string; source: 'oauth' | 'env' }> {
    const entry = await this.loadOAuthEntry();
    if (entry) {
      if (forceRefresh || this.isExpired(entry.token)) {
        const refreshed = await this.refreshAccessToken(entry, failedAccessToken);
        return { token: refreshed.token.access_token, source: 'oauth' };
      }
      return { token: entry.token.access_token, source: 'oauth' };
    }

    const envToken = process.env.UP_API_TOKEN?.trim();
    if (envToken) {
      return { token: envToken, source: 'env' };
    }

    throw new UpAuthError(
      'No Up Bank OAuth session found in ~/.gemini/antigravity/mcp_oauth_tokens.json (and UP_API_TOKEN is not set). Connect Up Bank in Antigravity MCP settings first.',
    );
  }

  private async rpcRequest<T>(method: string, params: Record<string, unknown>, retryOn401 = true): Promise<T> {
    const { token, source } = await this.getBearerToken(false);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    };
    if (this.sessionId) {
      headers['mcp-session-id'] = this.sessionId;
    }

    const res = await this.fetchImpl(this.mcpUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: this.rpcId++,
        method,
        params,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.status === 401 && retryOn401 && source === 'oauth') {
      await this.getBearerToken(true, token);
      this.initialized = false;
      this.sessionId = null;
      return this.rpcRequest<T>(method, params, false);
    }

    if (!res.ok) {
      throw new Error(`Up MCP request "${method}" failed with HTTP ${res.status}`);
    }

    const nextSid = res.headers.get('mcp-session-id');
    if (nextSid) {
      this.sessionId = nextSid;
    }

    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    let payload: { result?: T; error?: { code?: number; message?: string } };

    if (contentType.includes('text/event-stream')) {
      const dataLines = text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter(Boolean);
      if (dataLines.length === 0) {
        throw new Error(`Up MCP "${method}" returned an empty SSE stream.`);
      }
      payload = JSON.parse(dataLines[dataLines.length - 1]);
    } else {
      payload = JSON.parse(text);
    }

    if (payload.error) {
      throw new Error(`Up MCP "${method}" error: ${payload.error.message || 'Unknown RPC error'}`);
    }
    if (payload.result === undefined) {
      throw new Error(`Up MCP "${method}" returned no result.`);
    }
    return payload.result;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.rpcRequest('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'up-dashboard', version: '1.0.0' },
    }).then(() => {
      this.initialized = true;
    });
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  async callTool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.ensureInitialized();
    const res = await this.rpcRequest<{
      content?: Array<{ type: string; text?: string }>;
      isError?: boolean;
    }>('tools/call', { name, arguments: args });

    const text = res.content?.find((c) => c.type === 'text')?.text ?? '';
    if (res.isError) {
      throw new Error(`Up MCP tool "${name}" failed: ${text || 'unknown error'}`);
    }
    if (!text) {
      throw new Error(`Up MCP tool "${name}" returned empty content.`);
    }
    return JSON.parse(text) as T;
  }

  private async fetchAllAccounts(): Promise<RawUpAccount[]> {
    const items: RawUpAccount[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const args: Record<string, unknown> = cursor
        ? { pageAfter: cursor }
        : { pageSize: DEFAULT_LIST_PAGE_SIZE };
      const res = await this.callTool<PaginatedResponse<RawUpAccount>>('list_accounts', args);
      if (Array.isArray(res.data)) {
        for (const acc of res.data) {
          if (!seen.has(acc.id)) {
            seen.add(acc.id);
            items.push(acc);
          }
        }
      }
      cursor = res.pagination?.pageAfter ?? null;
      if (!cursor) break;
    }
    return items;
  }

  private async fetchAllSavers(): Promise<RawUpSaver[]> {
    const items: RawUpSaver[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const args: Record<string, unknown> = cursor
        ? { pageAfter: cursor }
        : { pageSize: DEFAULT_LIST_PAGE_SIZE };
      const res = await this.callTool<PaginatedResponse<RawUpSaver>>('list_savers', args);
      if (Array.isArray(res.data)) {
        for (const saver of res.data) {
          if (!seen.has(saver.id)) {
            seen.add(saver.id);
            items.push(saver);
          }
        }
      }
      cursor = res.pagination?.pageAfter ?? null;
      if (!cursor) break;
    }
    return items;
  }

  private async fetchAllCategories(): Promise<RawUpCategory[]> {
    const res = await this.callTool<{ data: RawUpCategory[] }>('list_categories', {});
    return Array.isArray(res.data) ? res.data : [];
  }

  private async fetchTransactionsWindow(sinceIso: string, untilIso: string): Promise<RawUpTransaction[]> {
    const items: RawUpTransaction[] = [];
    const seenIds = new Set<string>();
    const sinceMs = Date.parse(sinceIso);
    let cursor: string | null = null;

    for (let page = 0; page < this.maxPagesPerSlice; page += 1) {
      // Up MCP cursor rules: when specifying pageAfter, pass no other filter or pageSize arguments.
      const args: Record<string, unknown> = cursor
        ? { pageAfter: cursor }
        : { filterSince: sinceIso, filterUntil: untilIso, pageSize: DEFAULT_TX_PAGE_SIZE };

      const res = await this.callTool<PaginatedResponse<RawUpTransaction>>('list_transactions', args);
      const batch = Array.isArray(res.data) ? res.data : [];
      if (batch.length === 0) break;

      let reachedOlderThanSince = false;
      for (const tx of batch) {
        if (seenIds.has(tx.id)) continue;
        seenIds.add(tx.id);
        items.push(tx);
        const createdMs = Date.parse(tx.attributes.createdAt);
        if (Number.isFinite(createdMs) && createdMs < sinceMs) {
          reachedOlderThanSince = true;
        }
      }

      cursor = res.pagination?.pageAfter ?? null;
      if (!cursor || reachedOlderThanSince) break;
    }

    return items;
  }

  private async fetchAllTransactions(historyStartMs: number, nowMs: number): Promise<RawUpTransaction[]> {
    // Partition the history window into up to 4 parallel time slices (~93d each for 370d)
    // so global list_transactions ingests ALL accounts (Transactional + Savers + Home Loan) in ~10s.
    const totalMs = Math.max(86_400_000, nowMs - historyStartMs);
    const sliceCount = Math.min(4, Math.max(1, Math.ceil(totalMs / (95 * 86_400_000))));
    const sliceMs = Math.ceil(totalMs / sliceCount);

    const windows = Array.from({ length: sliceCount }, (_, idx) => {
      const endMs = nowMs - idx * sliceMs;
      // 1-second overlap prevents boundary drops; dedup by tx.id eliminates duplicates cleanly.
      const startMs = Math.max(historyStartMs, endMs - sliceMs - 1000);
      return {
        sinceIso: new Date(startMs).toISOString(),
        untilIso: new Date(endMs).toISOString(),
      };
    });

    const sliceResults = await Promise.all(
      windows.map((w) => this.fetchTransactionsWindow(w.sinceIso, w.untilIso)),
    );

    const byId = new Map<string, RawUpTransaction>();
    for (const list of sliceResults) {
      for (const tx of list) {
        byId.set(tx.id, tx);
      }
    }

    return Array.from(byId.values()).sort(
      (a, b) => Date.parse(b.attributes.createdAt) - Date.parse(a.attributes.createdAt),
    );
  }

  async getDataset(forceRefresh = false): Promise<{ dataset: UpRawDataset; cacheHit: boolean }> {
    const now = Date.now();
    if (!forceRefresh && this.cachedDataset && this.cachedDataset.expiresAt > now) {
      return { dataset: this.cachedDataset.data, cacheHit: true };
    }

    if (!forceRefresh && this.inFlightFetch) {
      const dataset = await this.inFlightFetch;
      return { dataset, cacheHit: true };
    }

    const loadPromise = (async (): Promise<UpRawDataset> => {
      const nowMs = Date.now();
      const historyStartMs = nowMs - this.historyDays * 24 * 60 * 60 * 1000;
      const historyStartIso = new Date(historyStartMs).toISOString();

      // Ensure MCP session is initialized once before launching parallel metadata + transaction fetches
      await this.ensureInitialized();

      const [accounts, savers, categories, transactions] = await Promise.all([
        this.fetchAllAccounts(),
        this.fetchAllSavers(),
        this.fetchAllCategories(),
        this.fetchAllTransactions(historyStartMs, nowMs),
      ]);

      const dataset: UpRawDataset = {
        fetchedAt: new Date().toISOString(),
        accounts,
        savers,
        categories,
        transactions,
        historyStartIso,
      };

      this.cachedDataset = {
        data: dataset,
        expiresAt: Date.now() + this.cacheTtlMs,
      };
      return dataset;
    })();

    this.inFlightFetch = loadPromise;
    try {
      const dataset = await loadPromise;
      return { dataset, cacheHit: false };
    } finally {
      if (this.inFlightFetch === loadPromise) {
        this.inFlightFetch = null;
      }
    }
  }

  invalidateCache(): void {
    this.cachedDataset = null;
  }
}
