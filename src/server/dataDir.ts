import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DataDirPaths {
  dataDir: string;
  triageStatePath: string;
  betasharesStatePath: string;
}

export function parseDataDirArg(argv: string[] = process.argv.slice(2)): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length).trim() || null;
    }
    if (arg.startsWith('--data_dir=')) {
      return arg.slice('--data_dir='.length).trim() || null;
    }
    if ((arg === '--data-dir' || arg === '--data_dir') && argv[i + 1]) {
      return argv[i + 1].trim() || null;
    }
  }
  return null;
}

export function ensureDataDir(overrideDir?: string): DataDirPaths {
  const resolved =
    overrideDir?.trim() ||
    parseDataDirArg() ||
    process.env.UP_DASHBOARD_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'up-dashboard', '.data');

  fs.mkdirSync(resolved, { recursive: true });
  return {
    dataDir: resolved,
    triageStatePath: path.join(resolved, 'state.json'),
    betasharesStatePath: path.join(resolved, 'betashares.json'),
  };
}
