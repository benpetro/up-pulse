export interface AsxQuote {
  ticker: string;
  priceAud: number;
  prevCloseAud: number | null;
  dayChangePct: number | null;
  longName: string | null;
  fetchedAt: string;
}

export interface AsxQuoteFetcherOptions {
  cacheTtlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_QUOTE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_QUOTE_TIMEOUT_MS = 8_000;

function roundPct(val: number): number {
  return Math.round(val * 100) / 100;
}

export class AsxQuoteClient {
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, { quote: AsxQuote | null; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<AsxQuote | null>>();

  constructor(options: AsxQuoteFetcherOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_QUOTE_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_QUOTE_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async fetchQuote(tickerRaw: string, forceRefresh = false): Promise<AsxQuote | null> {
    const ticker = tickerRaw.trim().toUpperCase();
    if (!ticker) return null;

    const now = Date.now();
    if (!forceRefresh) {
      const cached = this.cache.get(ticker);
      if (cached && cached.expiresAt > now) {
        return cached.quote;
      }
      const pending = this.inFlight.get(ticker);
      if (pending) return pending;
    }

    const work = (async (): Promise<AsxQuote | null> => {
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}.AX?range=5d&interval=1d`;
        const res = await this.fetchImpl(url, {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!res.ok) {
          this.cache.set(ticker, { quote: null, expiresAt: Date.now() + 60_000 });
          return null;
        }

        const payload = (await res.json()) as {
          chart?: {
            result?: Array<{
              meta?: {
                regularMarketPrice?: number;
                chartPreviousClose?: number;
                previousClose?: number;
                longName?: string;
                shortName?: string;
              };
              indicators?: {
                quote?: Array<{
                  close?: Array<number | null>;
                }>;
              };
            }>;
          };
        };

        const chartResult = payload.chart?.result?.[0];
        const meta = chartResult?.meta;
        const priceAud =
          typeof meta?.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
            ? meta.regularMarketPrice
            : null;

        if (priceAud === null || priceAud <= 0) {
          this.cache.set(ticker, { quote: null, expiresAt: Date.now() + 60_000 });
          return null;
        }

        // For range=5d, meta.chartPreviousClose is 5 trading days ago; prefer the second-to-last
        // daily close from indicators.quote[0].close for an accurate 1-day previous close.
        const validCloses = (chartResult?.indicators?.quote?.[0]?.close ?? []).filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
        );
        const seriesPrevClose =
          validCloses.length >= 2 ? validCloses[validCloses.length - 2] : null;

        const rawPrev =
          seriesPrevClose ??
          (typeof meta?.previousClose === 'number' && Number.isFinite(meta.previousClose)
            ? meta.previousClose
            : typeof meta?.chartPreviousClose === 'number' && Number.isFinite(meta.chartPreviousClose)
              ? meta.chartPreviousClose
              : null);
        const prevCloseAud = rawPrev !== null && rawPrev > 0 ? Math.round(rawPrev * 10_000) / 10_000 : null;
        const dayChangePct =
          prevCloseAud !== null ? roundPct(((priceAud - prevCloseAud) / prevCloseAud) * 100) : null;

        const quote: AsxQuote = {
          ticker,
          priceAud,
          prevCloseAud,
          dayChangePct,
          longName:
            (typeof meta?.longName === 'string' && meta.longName.trim()) ||
            (typeof meta?.shortName === 'string' && meta.shortName.trim()) ||
            null,
          fetchedAt: new Date().toISOString(),
        };

        this.cache.set(ticker, { quote, expiresAt: Date.now() + this.cacheTtlMs });
        return quote;
      } catch {
        this.cache.set(ticker, { quote: null, expiresAt: Date.now() + 60_000 });
        return null;
      }
    })();

    this.inFlight.set(ticker, work);
    try {
      return await work;
    } finally {
      if (this.inFlight.get(ticker) === work) {
        this.inFlight.delete(ticker);
      }
    }
  }

  async fetchQuotes(tickers: string[], forceRefresh = false): Promise<Map<string, AsxQuote>> {
    const unique = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
    const results = await Promise.all(
      unique.map(async (ticker) => [ticker, await this.fetchQuote(ticker, forceRefresh)] as const),
    );
    const map = new Map<string, AsxQuote>();
    for (const [ticker, quote] of results) {
      if (quote) map.set(ticker, quote);
    }
    return map;
  }

  clearCache(): void {
    this.cache.clear();
  }
}
