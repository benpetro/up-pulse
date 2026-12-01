import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CustomBillReminder,
  SaveTriageStateInput,
  TriageItemOverride,
  TriageState,
  TriageStatus,
} from '../shared/types.js';

const VALID_STATUSES = new Set<TriageStatus>([
  'default',
  'essential',
  'avoidable',
  'cancelled',
  'snoozed',
]);

export function emptyTriageState(): TriageState {
  return {
    overrides: {},
    customBills: [],
    updatedAt: new Date().toISOString(),
  };
}

export class TriageStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<TriageState> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<TriageState>;
      const overrides: Record<string, TriageItemOverride> = {};
      if (parsed.overrides && typeof parsed.overrides === 'object') {
        for (const [k, v] of Object.entries(parsed.overrides)) {
          if (v && typeof v === 'object' && VALID_STATUSES.has(v.status)) {
            overrides[k] = {
              status: v.status,
              note: typeof v.note === 'string' ? v.note : undefined,
              updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
            };
          }
        }
      }
      const customBills: CustomBillReminder[] = Array.isArray(parsed.customBills)
        ? parsed.customBills.filter(
            (b): b is CustomBillReminder =>
              Boolean(
                b &&
                  typeof b.id === 'string' &&
                  typeof b.displayName === 'string' &&
                  typeof b.amountCents === 'number' &&
                  typeof b.nextDueAt === 'string',
              ),
          )
        : [];
      return {
        overrides,
        customBills,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return emptyTriageState();
      }
      return emptyTriageState();
    }
  }

  async save(state: TriageState): Promise<TriageState> {
    const next: TriageState = {
      overrides: state.overrides,
      customBills: state.customBills,
      updatedAt: new Date().toISOString(),
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
    return next;
  }

  async applyMutation(input: SaveTriageStateInput): Promise<TriageState> {
    const state = await this.load();
    const now = new Date().toISOString();

    if (input.itemId && input.itemId.trim()) {
      const id = input.itemId.trim();
      const status = input.status ?? state.overrides[id]?.status ?? 'default';
      if (!VALID_STATUSES.has(status)) {
        throw new Error(`Invalid triage status: ${status}`);
      }
      const note = input.note !== undefined ? input.note.trim() || undefined : state.overrides[id]?.note;
      if (status === 'default' && !note) {
        delete state.overrides[id];
      } else {
        state.overrides[id] = { status, note, updatedAt: now };
      }
    }

    if (input.upsertCustomBill) {
      const bill = input.upsertCustomBill;
      const idx = state.customBills.findIndex((b) => b.id === bill.id);
      if (idx >= 0) {
        state.customBills[idx] = bill;
      } else {
        state.customBills.push(bill);
      }
    }

    if (input.deleteCustomBillId) {
      state.customBills = state.customBills.filter((b) => b.id !== input.deleteCustomBillId);
    }

    return this.save(state);
  }
}
