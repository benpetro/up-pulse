import { useCallback, useEffect, useRef, useState } from 'react';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  AccountScope,
  DashboardSnapshot,
  DashboardTab,
  DateRangePreset,
  LaunchPayload,
  SaveTriageStateInput,
  TransactionsDrilldownInput,
  TransactionsDrilldownResult,
  TriageState,
} from '../../shared/types.js';

interface HostCapabilitiesState {
  serverTools: boolean;
  message: boolean;
  openLinks: boolean;
}

function isDashboardSnapshot(val: unknown): val is DashboardSnapshot {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return Boolean(obj.meta && obj.kpis && obj.bills && obj.leaks && Array.isArray(obj.timeseries));
}

function isLaunchPayload(val: unknown): val is LaunchPayload {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.initialAccountScope === 'string' &&
    typeof obj.initialRange === 'string' &&
    typeof obj.initialTab === 'string'
  );
}

function extractStructuredPayload(result: unknown): unknown {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent;
  }
  if (Array.isArray(r.content)) {
    for (const block of r.content) {
      if (block && typeof block === 'object' && 'text' in block && typeof block.text === 'string') {
        try {
          return JSON.parse(block.text);
        } catch {
          // non-JSON text content
        }
      }
    }
  }
  return null;
}

function extractErrorText(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  if (r.isError) {
    if (Array.isArray(r.content)) {
      const texts = r.content
        .map((c) => (c && typeof c === 'object' && 'text' in c ? String(c.text) : ''))
        .filter(Boolean);
      if (texts.length > 0) return texts.join(' ');
    }
    return 'The Up Pulse server returned an error.';
  }
  const structured = r.structuredContent as Record<string, unknown> | undefined;
  if (structured && typeof structured.error === 'string' && structured.error) {
    return structured.error;
  }
  return null;
}

export function useUpPulseApp() {
  const appRef = useRef<App | null>(null);
  const connectedRef = useRef(false);
  const initialFetchTriggeredRef = useRef(false);
  const toolInputReceivedRef = useRef(false);
  const activeRequestIdRef = useRef(0);
  const accountScopeRef = useRef<AccountScope>('all');
  const rangeRef = useRef<DateRangePreset>('30d');
  const excludeInvestmentsRef = useRef<boolean>(true);

  const [connected, setConnected] = useState(false);
  const [capabilities, setCapabilities] = useState<HostCapabilitiesState>({
    serverTools: true,
    message: false,
    openLinks: false,
  });

  const [tab, setTab] = useState<DashboardTab>('overview');
  const [accountScope, setAccountScope] = useState<AccountScope>('all');
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [excludeInvestments, setExcludeInvestments] = useState<boolean>(true);

  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [launchHeadline, setLaunchHeadline] = useState<LaunchPayload['headline'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2600);
  }, []);

  const loadSnapshot = useCallback(
    async (opts: {
      accountScope: AccountScope;
      range: DateRangePreset;
      excludeInvestments?: boolean;
      forceRefresh?: boolean;
      silent?: boolean;
    }) => {
      const app = appRef.current;
      if (!app || !connectedRef.current) return;

      const reqId = ++activeRequestIdRef.current;
      initialFetchTriggeredRef.current = true;
      const excl =
        opts.excludeInvestments !== undefined
          ? opts.excludeInvestments
          : excludeInvestmentsRef.current;

      if (!opts.silent) {
        setRefreshing(true);
      }
      setError(null);

      try {
        const res = await app.callServerTool({
          name: 'get_dashboard_snapshot',
          arguments: {
            accountScope: opts.accountScope,
            range: opts.range,
            excludeInvestments: excl,
            forceRefresh: Boolean(opts.forceRefresh),
          },
        });

        if (reqId !== activeRequestIdRef.current) return;

        const errText = extractErrorText(res);
        if (errText) {
          setError(errText);
          setLoading(false);
          setRefreshing(false);
          return;
        }

        const payload = extractStructuredPayload(res);
        if (isDashboardSnapshot(payload)) {
          setSnapshot(payload);
          setError(null);
        } else {
          setError('Unexpected response format from get_dashboard_snapshot.');
        }
      } catch (err) {
        if (reqId !== activeRequestIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load Up Bank snapshot.');
      } finally {
        if (reqId === activeRequestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const app = new App({ name: 'Up Pulse', version: '1.0.0' }, {});
    appRef.current = app;
    let fallbackTimer: number | undefined;

    // Register all handlers BEFORE connect() per MCP Apps specification
    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.setAttribute('data-theme', ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
    };

    app.ontoolinput = ({ arguments: args }) => {
      toolInputReceivedRef.current = true;
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
      if (!args || typeof args !== 'object') return;
      const a = args as Record<string, unknown>;
      const requestedTab = a.initialTab ?? a.tab;
      if (
        typeof requestedTab === 'string' &&
        ['overview', 'bills', 'leaks', 'investments', 'savings'].includes(requestedTab)
      ) {
        setTab(requestedTab as DashboardTab);
      }
      if (typeof a.accountScope === 'string' && a.accountScope.trim()) {
        accountScopeRef.current = a.accountScope as AccountScope;
        setAccountScope(a.accountScope as AccountScope);
      }
      if (typeof a.range === 'string' && ['30d', '3m', '6m', '12m'].includes(a.range)) {
        rangeRef.current = a.range as DateRangePreset;
        setRange(a.range as DateRangePreset);
      }
      if (typeof a.excludeInvestments === 'boolean') {
        excludeInvestmentsRef.current = a.excludeInvestments;
        setExcludeInvestments(a.excludeInvestments);
      }
    };

    app.ontoolresult = (result) => {
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
      const errText = extractErrorText(result);
      if (errText) {
        setError(errText);
        setLoading(false);
        return;
      }

      const payload = extractStructuredPayload(result);
      if (isDashboardSnapshot(payload)) {
        initialFetchTriggeredRef.current = true;
        accountScopeRef.current = payload.meta.accountScope;
        rangeRef.current = payload.meta.range;
        if (typeof payload.meta.excludeInvestments === 'boolean') {
          excludeInvestmentsRef.current = payload.meta.excludeInvestments;
          setExcludeInvestments(payload.meta.excludeInvestments);
        }
        setSnapshot(payload);
        setAccountScope(payload.meta.accountScope);
        setRange(payload.meta.range);
        setError(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (isLaunchPayload(payload)) {
        const nextExcl =
          typeof payload.initialExcludeInvestments === 'boolean'
            ? payload.initialExcludeInvestments
            : true;
        accountScopeRef.current = payload.initialAccountScope;
        rangeRef.current = payload.initialRange;
        excludeInvestmentsRef.current = nextExcl;
        setTab(payload.initialTab);
        setAccountScope(payload.initialAccountScope);
        setRange(payload.initialRange);
        setExcludeInvestments(nextExcl);
        if (payload.headline) {
          setLaunchHeadline(payload.headline);
        }
        if (payload.error) {
          setError(payload.error);
          setLoading(false);
          return;
        }
        void loadSnapshot({
          accountScope: payload.initialAccountScope,
          range: payload.initialRange,
          excludeInvestments: nextExcl,
        });
      }
    };

    app.ontoolcancelled = () => {
      setRefreshing(false);
    };

    void app
      .connect()
      .then(() => {
        connectedRef.current = true;
        setConnected(true);

        const ctx = app.getHostContext();
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.setAttribute('data-theme', ctx.theme);
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }

        const caps = app.getHostCapabilities();
        setCapabilities({
          serverTools: Boolean(caps?.serverTools ?? true),
          message: Boolean(caps?.message),
          openLinks: Boolean(caps?.openLinks),
        });

        // Only pull directly if the host never sent ontoolinput/ontoolresult (e.g. standalone harness)
        fallbackTimer = window.setTimeout(() => {
          if (!initialFetchTriggeredRef.current && !toolInputReceivedRef.current) {
            void loadSnapshot({
              accountScope: accountScopeRef.current,
              range: rangeRef.current,
              excludeInvestments: excludeInvestmentsRef.current,
            });
          }
        }, 650);
      })
      .catch((err) => {
        setError(
          err instanceof Error
            ? `Failed to connect to Antigravity host: ${err.message}`
            : 'Failed to connect to Antigravity host.',
        );
        setLoading(false);
      });

    return () => {
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
      }
    };
  }, [loadSnapshot]);

  const changeScope = useCallback(
    (nextScope: AccountScope) => {
      accountScopeRef.current = nextScope;
      setAccountScope(nextScope);
      void loadSnapshot({
        accountScope: nextScope,
        range,
        excludeInvestments: excludeInvestmentsRef.current,
      });
    },
    [loadSnapshot, range],
  );

  const changeRange = useCallback(
    (nextRange: DateRangePreset) => {
      rangeRef.current = nextRange;
      setRange(nextRange);
      void loadSnapshot({
        accountScope,
        range: nextRange,
        excludeInvestments: excludeInvestmentsRef.current,
      });
    },
    [loadSnapshot, accountScope],
  );

  const changeExcludeInvestments = useCallback(
    (nextExclude: boolean) => {
      excludeInvestmentsRef.current = nextExclude;
      setExcludeInvestments(nextExclude);
      void loadSnapshot({
        accountScope,
        range,
        excludeInvestments: nextExclude,
      });
    },
    [loadSnapshot, accountScope, range],
  );

  const refresh = useCallback(() => {
    void loadSnapshot({
      accountScope,
      range,
      excludeInvestments: excludeInvestmentsRef.current,
      forceRefresh: true,
    });
  }, [loadSnapshot, accountScope, range]);

  const fetchDrilldown = useCallback(
    async (input: TransactionsDrilldownInput): Promise<TransactionsDrilldownResult> => {
      const app = appRef.current;
      if (!app || !connectedRef.current) {
        throw new Error('Not connected to server');
      }
      const resolvedExclude =
        input.excludeInvestments !== undefined
          ? input.excludeInvestments
          : input.onlyInvestments ||
              input.onlyInflows ||
              Boolean(input.accountId) ||
              input.categoryId === 'investments'
            ? false
            : excludeInvestmentsRef.current;

      const res = await app.callServerTool({
        name: 'get_transactions_drilldown',
        arguments: {
          accountScope,
          range,
          excludeInvestments: resolvedExclude,
          ...input,
        },
      });
      const errText = extractErrorText(res);
      if (errText) {
        throw new Error(errText);
      }
      const payload = extractStructuredPayload(res) as TransactionsDrilldownResult | null;
      if (!payload || !Array.isArray(payload.transactions)) {
        throw new Error('Invalid transaction drill-down response');
      }
      return payload;
    },
    [accountScope, range],
  );

  const saveTriage = useCallback(
    async (input: SaveTriageStateInput): Promise<TriageState | null> => {
      const app = appRef.current;
      if (!app || !connectedRef.current) return null;

      // Optimistic local patch for snappy triage feedback
      if (input.itemId && input.status) {
        const targetId = input.itemId;
        const targetStatus = input.status;
        setSnapshot((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            bills: {
              ...prev.bills,
              items: prev.bills.items.map((item) =>
                item.id === targetId ? { ...item, triageStatus: targetStatus } : item,
              ),
            },
            leaks: {
              ...prev.leaks,
              candidates: prev.leaks.candidates.map((cand) =>
                cand.id === targetId ? { ...cand, triageStatus: targetStatus } : cand,
              ),
            },
          };
        });
      }

      try {
        const res = await app.callServerTool({
          name: 'save_triage_state',
          arguments: input as Record<string, unknown>,
        });
        const errText = extractErrorText(res);
        if (errText) {
          showToast(errText);
          return null;
        }
        const statePayload = extractStructuredPayload(res) as TriageState | null;
        if (input.upsertCustomBill) {
          showToast(`Saved bill reminder: ${input.upsertCustomBill.displayName}`);
        } else if (input.deleteCustomBillId) {
          showToast('Removed custom bill reminder');
        } else if (input.status) {
          const labels: Record<string, string> = {
            essential: 'Marked as Essential',
            avoidable: 'Flagged as Avoidable',
            cancelled: 'Dismissed from list',
            snoozed: 'Snoozed item',
            default: 'Reset triage status',
          };
          showToast(labels[input.status] ?? 'Saved triage status');
        }
        // Refresh silently so KPI totals and bill summaries recalculate server-side
        void loadSnapshot({ accountScope, range, silent: true });
        return statePayload;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not save triage state');
        return null;
      }
    },
    [accountScope, range, loadSnapshot, showToast],
  );

  const openExternalLink = useCallback(
    (url: string) => {
      const app = appRef.current;
      if (!app || !capabilities.openLinks) return;
      if (!/^https?:\/\//i.test(url)) return;
      void app.openLink({ url });
    },
    [capabilities.openLinks],
  );

  const sendChatMessage = useCallback(
    async (text: string): Promise<boolean> => {
      const app = appRef.current;
      if (!app || !connectedRef.current || !capabilities.message) return false;
      try {
        const res = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        if (res?.isError) {
          showToast('Host declined message request');
          return false;
        }
        showToast('Sent Betashares sync request to chat');
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to send message');
        return false;
      }
    },
    [capabilities.message, showToast],
  );

  return {
    connected,
    capabilities,
    tab,
    setTab,
    accountScope,
    changeScope,
    range,
    changeRange,
    excludeInvestments,
    changeExcludeInvestments,
    snapshot,
    launchHeadline,
    loading,
    refreshing,
    error,
    toast,
    refresh,
    fetchDrilldown,
    saveTriage,
    openExternalLink,
    sendChatMessage,
  };
}
