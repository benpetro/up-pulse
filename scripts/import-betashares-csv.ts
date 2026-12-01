import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseBetasharesCsv } from '../src/server/betasharesCsvParser.js';
import { BetasharesStore } from '../src/server/betasharesStore.js';
import type { BetasharesAccountType } from '../src/shared/types.js';

interface CliArgs {
  filePath: string;
  accountName: string;
  accountType: BetasharesAccountType;
  accountKey?: string;
  replaceAccount: boolean;
  watermark: string | null;
  dataDir: string;
  dryRun: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  let filePath = '';
  let accountName = '';
  let accountType: BetasharesAccountType = 'personal';
  let accountKey: string | undefined;
  let replaceAccount = true;
  let watermark: string | null = null;
  let dataDir =
    process.env.UP_DASHBOARD_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'up-dashboard');
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--no-replace-account') replaceAccount = false;
    else if (arg === '--replace-account') replaceAccount = true;
    else if (arg === '--file' && argv[i + 1]) filePath = argv[++i];
    else if (arg.startsWith('--file=')) filePath = arg.slice('--file='.length);
    else if (arg === '--account-name' && argv[i + 1]) accountName = argv[++i];
    else if (arg.startsWith('--account-name=')) accountName = arg.slice('--account-name='.length);
    else if (arg === '--account-type' && argv[i + 1]) {
      accountType = argv[++i] as BetasharesAccountType;
    } else if (arg.startsWith('--account-type=')) {
      accountType = arg.slice('--account-type='.length) as BetasharesAccountType;
    } else if (arg === '--account-key' && argv[i + 1]) accountKey = argv[++i];
    else if (arg.startsWith('--account-key=')) accountKey = arg.slice('--account-key='.length);
    else if (arg === '--watermark' && argv[i + 1]) watermark = argv[++i];
    else if (arg.startsWith('--watermark=')) watermark = arg.slice('--watermark='.length);
    else if (arg === '--data-dir' && argv[i + 1]) dataDir = argv[++i];
    else if (arg.startsWith('--data-dir=')) dataDir = arg.slice('--data-dir='.length);
  }

  if (!filePath || !accountName) {
    throw new Error(
      'Usage: import-betashares-csv --file <path> --account-name <name> --account-type <trust|kids|personal> [--account-key <key>] [--watermark YYYY-MM-DD] [--dry-run]',
    );
  }
  if (!['trust', 'kids', 'personal'].includes(accountType)) {
    throw new Error(`Invalid --account-type "${accountType}". Expected trust, kids, or personal.`);
  }

  return {
    filePath,
    accountName,
    accountType,
    accountKey,
    replaceAccount,
    watermark,
    dataDir,
    dryRun,
  };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const csvText = await fs.readFile(args.filePath, 'utf8');
  const parsed = parseBetasharesCsv({
    csvText,
    accountName: args.accountName,
    accountType: args.accountType,
    accountKey: args.accountKey,
  });

  const effectiveWatermark =
    args.watermark ?? parsed.latestDate ?? new Date().toISOString().slice(0, 10);

  if (args.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          accountKey: parsed.accountKey,
          accountName: parsed.accountName,
          accountType: parsed.accountType,
          ordersParsed: parsed.orders.length,
          distributionsParsed: parsed.distributions.length,
          skippedRows: parsed.skippedRows,
          latestDate: parsed.latestDate,
          watermark: effectiveWatermark,
        },
        null,
        2,
      ),
    );
    return;
  }

  const storePath = path.join(args.dataDir, 'betashares.json');
  const store = new BetasharesStore(storePath);
  const res = await store.mergeEvents({
    orders: parsed.orders,
    distributions: parsed.distributions,
    replaceAccountKeys: args.replaceAccount ? [parsed.accountKey] : undefined,
    accountWatermarks: { [parsed.accountKey]: effectiveWatermark },
  });

  console.log(
    JSON.stringify(
      {
        dryRun: false,
        storePath,
        accountKey: parsed.accountKey,
        watermark: effectiveWatermark,
        skippedRows: parsed.skippedRows,
        ...res,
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
