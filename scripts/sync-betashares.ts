import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseBetasharesEmail } from '../src/server/betasharesParser.js';
import { BetasharesStore } from '../src/server/betasharesStore.js';
import type {
  BetasharesDistributionEvent,
  BetasharesOrderEvent,
  RawBetasharesEmailInput,
} from '../src/shared/types.js';

const execFileAsync = promisify(execFile);

export const BETASHARES_BASE_GMAIL_QUERY =
  '(from:orders@notification.betashares.com.au OR (from:updates@account.betashares.com.au "received income"))';

export interface BuildGmailSyncQueryOptions {
  full?: boolean;
  sinceYmd?: string | null;
  lastEmailDate?: string | null;
  overlapDays?: number;
}

export interface GmailSyncQueryResult {
  query: string;
  mode: 'full' | 'incremental';
  cutoffYmd: string | null;
}

function shiftYmd(ymd: string, deltaDays: number): string | null {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

/**
 * Builds the Gmail search query for full backfill or incremental sync.
 * Incremental mode subtracts `overlapDays` (default 2) from `lastEmailDate`
 * so timezone boundaries or late-arriving emails are never skipped.
 */
export function buildGmailSyncQuery(options: BuildGmailSyncQueryOptions): GmailSyncQueryResult {
  const overlapDays = Math.max(0, options.overlapDays ?? 2);
  if (!options.full) {
    let cutoffYmd: string | null = null;
    if (options.sinceYmd && /^\d{4}-\d{2}-\d{2}$/.test(options.sinceYmd)) {
      cutoffYmd = options.sinceYmd;
    } else if (options.lastEmailDate) {
      cutoffYmd = shiftYmd(options.lastEmailDate, -overlapDays);
    }

    if (cutoffYmd) {
      const gmailDate = cutoffYmd.replace(/-/g, '/');
      return {
        query: `${BETASHARES_BASE_GMAIL_QUERY} after:${gmailDate}`,
        mode: 'incremental',
        cutoffYmd,
      };
    }
  }

  return {
    query: BETASHARES_BASE_GMAIL_QUERY,
    mode: 'full',
    cutoffYmd: null,
  };
}

interface CliArgs {
  dataDir: string;
  full: boolean;
  replace: boolean;
  since: string | null;
  account: string | null;
  max: number | null;
  concurrency: number;
  dryRun: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  let dataDir =
    process.env.UP_DASHBOARD_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'up-dashboard');
  let full = false;
  let replace = false;
  let since: string | null = null;
  let account: string | null = null;
  let max: number | null = null;
  let concurrency = 3;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--full') full = true;
    else if (arg === '--replace') replace = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--data-dir' && argv[i + 1]) dataDir = argv[++i];
    else if (arg.startsWith('--data-dir=')) dataDir = arg.slice('--data-dir='.length);
    else if (arg === '--since' && argv[i + 1]) since = argv[++i];
    else if (arg.startsWith('--since=')) since = arg.slice('--since='.length);
    else if (arg === '--account' && argv[i + 1]) account = argv[++i];
    else if (arg.startsWith('--account=')) account = arg.slice('--account='.length);
    else if (arg === '--max' && argv[i + 1]) max = Number(argv[++i]);
    else if (arg.startsWith('--max=')) max = Number(arg.slice('--max='.length));
    else if (arg === '--concurrency' && argv[i + 1]) concurrency = Number(argv[++i]);
    else if (arg.startsWith('--concurrency=')) concurrency = Number(arg.slice('--concurrency='.length));
  }

  return {
    dataDir,
    full,
    replace,
    since,
    account,
    max: max && Number.isFinite(max) && max > 0 ? Math.floor(max) : null,
    concurrency: Number.isFinite(concurrency) && concurrency >= 1 ? Math.min(8, Math.floor(concurrency)) : 3,
    dryRun,
  };
}

function parseRawGmailMessage(messageId: string, rawStdout: string): RawBetasharesEmailInput {
  const normalized = rawStdout.replace(/\r\n/g, '\n');
  const sepIdx = normalized.indexOf('\n---\n');
  const hdr = sepIdx >= 0 ? normalized.slice(0, sepIdx) : '';
  const body = sepIdx >= 0 ? normalized.slice(sepIdx + 5) : normalized;

  const meta: Record<string, string> = {};
  for (const line of hdr.split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      meta[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
  }

  return {
    messageId,
    from: meta.from || undefined,
    subject: meta.subject || undefined,
    date: meta.date || undefined,
    bodyText: body.trim(),
  };
}

async function runGmailCli(args: string[], account: string | null): Promise<string> {
  const env = account ? { ...process.env, AGY_ACCOUNT: account } : process.env;
  const { stdout } = await execFileAsync('gmail', args, {
    env,
    timeout: 30_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

async function fetchEmailWithRetry(
  messageId: string,
  account: string | null,
): Promise<RawBetasharesEmailInput | null> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const stdout = await runGmailCli(['readonly', 'get', messageId], account);
      if (stdout.trim()) {
        return parseRawGmailMessage(messageId, stdout);
      }
    } catch {
      // Retry with backoff
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  return null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const storePath = path.join(args.dataDir, 'betashares.json');
  const store = new BetasharesStore(storePath);
  const status = await store.getSyncStatus();

  const { query, mode, cutoffYmd } = buildGmailSyncQuery({
    full: args.full,
    sinceYmd: args.since,
    lastEmailDate: status.lastEmailDate,
  });
  const maxResults = args.max ?? (mode === 'full' ? 500 : 100);

  const searchJson = await runGmailCli(
    ['readonly', 'search', query, '--max', String(maxResults), '--json'],
    args.account,
  );
  const parsedSearch = JSON.parse(searchJson) as Array<{ id?: string }> | { messages?: Array<{ id?: string }> };
  const messageList = Array.isArray(parsedSearch) ? parsedSearch : parsedSearch.messages ?? [];
  const messageIds = messageList.map((m) => m.id).filter((id): id is string => Boolean(id));

  const fetched = await mapWithConcurrency(messageIds, args.concurrency, (id) =>
    fetchEmailWithRetry(id, args.account),
  );
  const rawEmails = fetched.filter((item): item is RawBetasharesEmailInput => item !== null);
  const failedFetchCount = messageIds.length - rawEmails.length;

  const orders: BetasharesOrderEvent[] = [];
  const distributions: BetasharesDistributionEvent[] = [];
  let unparsedCount = 0;

  for (const email of rawEmails) {
    const parsed = parseBetasharesEmail(email);
    if (parsed.orders.length === 0 && parsed.distributions.length === 0) {
      unparsedCount += 1;
    } else {
      orders.push(...parsed.orders);
      distributions.push(...parsed.distributions);
    }
  }

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          mode,
          query,
          cutoffYmd,
          storePath,
          emailsFound: messageIds.length,
          emailsFetched: rawEmails.length,
          failedFetchCount,
          parsedOrders: orders.length,
          parsedDistributions: distributions.length,
          unparsedCount,
          existingOrders: status.orderCount,
          existingDistributions: status.distributionCount,
        },
        null,
        2,
      ),
    );
    return;
  }

  const mergeResult = await store.mergeEvents({
    orders,
    distributions,
    replaceAll: args.replace,
    respectWatermarks: true,
  });

  console.log(
    JSON.stringify(
      {
        dryRun: false,
        mode,
        query,
        cutoffYmd,
        storePath,
        emailsFound: messageIds.length,
        emailsFetched: rawEmails.length,
        failedFetchCount,
        addedOrders: mergeResult.addedOrders,
        addedDistributions: mergeResult.addedDistributions,
        skippedDuplicates: mergeResult.skippedDuplicates,
        unparsedCount,
        totalOrders: mergeResult.totalOrders,
        totalDistributions: mergeResult.totalDistributions,
        lastEmailDate: mergeResult.lastEmailDate,
        portfolios: mergeResult.portfolios,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
