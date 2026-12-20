/**
 * Indicative market exchange rates for the Forex converter on the Analytics page.
 *
 * These rates are for reference only. They are never written to any TokenTrack record: payouts
 * and balances keep the rate they were saved with, and nothing here recalculates them.
 *
 * Providers (no account or key needed):
 *  - Live rates:  ExchangeRate-API open endpoint — one USD-based table covers every currency pair, and it
 *                 publishes when it last updated and when it will next update. Frankfurter (European
 *                 Central Bank reference rates) is the fallback, and it is also what the rest of the app uses.
 *  - History:     Frankfurter (ECB reference rates) — daily rates back to 1999 for the ~30 ECB currencies.
 *
 * Network access and storage are injected so everything here can be tested without a network.
 */

export interface RateProvider {
  name: string;
  url: string;
}

export const ER_API: RateProvider = { name: "ExchangeRate-API", url: "https://www.exchangerate-api.com" };
export const FRANKFURTER: RateProvider = { name: "European Central Bank via Frankfurter", url: "https://frankfurter.dev" };

export interface RateTable {
  /** Units of each currency per 1 USD, e.g. rates.PHP = 58.2. rates.USD is always 1. */
  rates: Record<string, number>;
  /** When the PROVIDER last updated these rates (ms since epoch). */
  updatedAt: number;
  /** True when the provider publishes a date but no time of day (ECB reference rates). */
  dateOnly: boolean;
  /** When the provider says it will next update, if it says. */
  nextUpdateAt: number | null;
  provider: RateProvider;
}

export interface LoadedRates {
  table: RateTable;
  /** The provider could not be reached, so this is the last table that was saved. */
  stale: boolean;
  /** No network request was made: the saved table is still current. */
  fromCache: boolean;
}

type FetchFn = (input: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

const CACHE_KEY = "tokentrack.fx.rates.v1";
const FRESH_MS = 6 * 60 * 60 * 1000;
const MIN_REFRESH_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 8000;

const ER_URL = "https://open.er-api.com/v6/latest/USD";
const FRANKFURTER_LATEST = [
  "https://api.frankfurter.dev/v1/latest?base=USD",
  "https://api.frankfurter.app/latest?from=USD",
];

interface Deps {
  fetchFn?: FetchFn;
  storage?: StorageLike | null;
  now?: number;
}

const defaultFetch = (): FetchFn => ((input, init) => fetch(input, init)) as FetchFn;
const defaultStorage = (): StorageLike | null => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
};

async function getJson(url: string, fetchFn: FetchFn): Promise<unknown> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetchFn(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const isRateMap = (v: unknown): v is Record<string, number> =>
  !!v && typeof v === "object" && Object.values(v as object).length > 0 &&
  Object.values(v as Record<string, unknown>).every((n) => typeof n === "number" && Number.isFinite(n) && n > 0);

export function parseErApi(json: unknown): RateTable | null {
  const j = json as Record<string, unknown> | null;
  if (!j || j["result"] !== "success" || !isRateMap(j["rates"])) return null;
  const rates = { ...(j["rates"] as Record<string, number>), USD: 1 };
  const updated = Number(j["time_last_update_unix"]) * 1000;
  const next = Number(j["time_next_update_unix"]) * 1000;
  if (!Number.isFinite(updated) || updated <= 0) return null;
  return { rates, updatedAt: updated, dateOnly: false, nextUpdateAt: Number.isFinite(next) && next > 0 ? next : null, provider: ER_API };
}

export function parseFrankfurterLatest(json: unknown): RateTable | null {
  const j = json as Record<string, unknown> | null;
  if (!j || !isRateMap(j["rates"]) || typeof j["date"] !== "string") return null;
  const updated = Date.parse(`${j["date"]}T00:00:00Z`);
  if (!Number.isFinite(updated)) return null;
  return { rates: { ...(j["rates"] as Record<string, number>), USD: 1 }, updatedAt: updated, dateOnly: true, nextUpdateAt: null, provider: FRANKFURTER };
}

function readCache(storage: StorageLike | null): { table: RateTable; fetchedAt: number } | null {
  try {
    const raw = storage?.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { table?: RateTable; fetchedAt?: number };
    if (!parsed.table || !isRateMap(parsed.table.rates) || typeof parsed.fetchedAt !== "number") return null;
    return { table: parsed.table, fetchedAt: parsed.fetchedAt };
  } catch {
    return null;
  }
}

/**
 * Loads the current rate table. A saved table is reused while it is still current (before the provider's
 * own next-update time, or for six hours), which keeps requests to the free providers to a minimum.
 * If no provider can be reached the last saved table is returned marked `stale`; with nothing saved
 * the result is null — callers must say the rate is unavailable, never invent one.
 */
export async function loadRates(opts: Deps & { force?: boolean } = {}): Promise<LoadedRates | null> {
  const fetchFn = opts.fetchFn ?? defaultFetch();
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const now = opts.now ?? Date.now();
  const cached = readCache(storage);

  if (cached) {
    const current = (cached.table.nextUpdateAt !== null && now < cached.table.nextUpdateAt) || now - cached.fetchedAt < FRESH_MS;
    const tooSoon = now - cached.fetchedAt < MIN_REFRESH_MS;
    if ((current && !opts.force) || tooSoon) return { table: cached.table, stale: false, fromCache: true };
  }

  const attempts: Array<{ url: string; parse: (j: unknown) => RateTable | null }> = [
    { url: ER_URL, parse: parseErApi },
    ...FRANKFURTER_LATEST.map((url) => ({ url, parse: parseFrankfurterLatest })),
  ];
  for (const { url, parse } of attempts) {
    try {
      const table = parse(await getJson(url, fetchFn));
      if (table) {
        try {
          storage?.setItem(CACHE_KEY, JSON.stringify({ table, fetchedAt: now }));
        } catch {
          /* storage full or unavailable — the rates still work for this visit */
        }
        return { table, stale: false, fromCache: false };
      }
    } catch {
      /* try the next provider */
    }
  }
  return cached ? { table: cached.table, stale: true, fromCache: true } : null;
}

/** How many units of `to` one unit of `from` buys, or null if either currency is unknown. */
export function crossRate(rates: Record<string, number>, from: string, to: string): number | null {
  const a = rates[from];
  const b = rates[to];
  if (!a || !b || a <= 0 || b <= 0) return null;
  return b / a;
}

// ── History ────────────────────────────────────────────────────────────────

export type RangeKey = "1M" | "3M" | "6M" | "1Y" | "5Y";
export const HISTORY_RANGES: { key: RangeKey; days: number }[] = [
  { key: "1M", days: 30 },
  { key: "3M", days: 91 },
  { key: "6M", days: 182 },
  { key: "1Y", days: 365 },
  { key: "5Y", days: 1826 },
];

export interface HistoryPoint {
  date: string;
  rate: number;
}

export interface HistoryResult {
  points: HistoryPoint[];
  provider: RateProvider;
}

const historyCache = new Map<string, { at: number; result: HistoryResult }>();
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Daily reference rates for one pair over a range, or null when none can be had (unsupported
 * currency, network failure, provider change). The chart simply says so — nothing is made up.
 */
export async function loadHistory(from: string, to: string, range: RangeKey, opts: Deps = {}): Promise<HistoryResult | null> {
  if (from === to) return null;
  const fetchFn = opts.fetchFn ?? defaultFetch();
  const now = opts.now ?? Date.now();
  const key = `${from}-${to}-${range}`;
  const hit = historyCache.get(key);
  if (hit && now - hit.at < FRESH_MS) return hit.result;

  const days = HISTORY_RANGES.find((r) => r.key === range)?.days ?? 30;
  const span = `${isoDay(now - days * 86_400_000)}..${isoDay(now)}`;
  const urls = [
    `https://api.frankfurter.dev/v1/${span}?base=${from}&symbols=${to}`,
    `https://api.frankfurter.app/${span}?from=${from}&to=${to}`,
  ];
  for (const url of urls) {
    try {
      const json = (await getJson(url, fetchFn)) as { rates?: Record<string, Record<string, number>> };
      const byDate = json?.rates;
      if (!byDate || typeof byDate !== "object") continue;
      const points = Object.entries(byDate)
        .map(([date, r]) => ({ date, rate: r?.[to] }))
        .filter((p): p is HistoryPoint => typeof p.rate === "number" && Number.isFinite(p.rate) && p.rate > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
      if (points.length >= 2) {
        const result = { points, provider: FRANKFURTER };
        historyCache.set(key, { at: now, result });
        return result;
      }
    } catch {
      /* try the next address */
    }
  }
  return null;
}

// ── Amounts, names and flags ───────────────────────────────────────────────

/** Reads what a person typed into an amount box ("1,250.50") — null if it isn't a usable number. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, "");
  if (cleaned === "" || !/^\d*\.?\d*$/.test(cleaned) || cleaned === ".") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** A converted amount for display: two decimals normally, more significant digits for tiny values. */
export function formatAmount(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (n !== 0 && Math.abs(n) < 1) return n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** An exchange rate for display, to six significant digits. */
export function formatRate(n: number): string {
  return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}

export function currencyName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "currency" }).of(code);
    if (name && name !== code) return name;
  } catch {
    /* fall through */
  }
  return code;
}

export const POPULAR_CURRENCIES = [
  "USD", "PHP", "EUR", "GBP", "JPY", "AUD", "CAD", "SGD", "HKD", "CNY", "KRW", "INR", "IDR", "MYR", "THB", "CHF", "NZD", "AED", "SAR",
];

const FLAGS: Record<string, string> = {
  USD: "us", EUR: "eu", GBP: "gb", JPY: "jp", AUD: "au", CAD: "ca", CHF: "ch", CNY: "cn", HKD: "hk", NZD: "nz", SEK: "se",
  KRW: "kr", SGD: "sg", NOK: "no", MXN: "mx", INR: "in", RUB: "ru", ZAR: "za", TRY: "tr", BRL: "br", TWD: "tw", DKK: "dk",
  PLN: "pl", THB: "th", IDR: "id", HUF: "hu", CZK: "cz", ILS: "il", CLP: "cl", PHP: "ph", AED: "ae", COP: "co", SAR: "sa",
  MYR: "my", RON: "ro", VND: "vn", EGP: "eg", PKR: "pk", BDT: "bd", NGN: "ng", KES: "ke", UAH: "ua", ARS: "ar", PEN: "pe",
  QAR: "qa", KWD: "kw", BHD: "bh", OMR: "om", JOD: "jo", LKR: "lk", MMK: "mm", KHR: "kh", LAK: "la", NPR: "np", ISK: "is",
  BGN: "bg", MAD: "ma", DZD: "dz", TND: "tn", GHS: "gh", TZS: "tz", UGX: "ug", ETB: "et", KZT: "kz", UZS: "uz", GEL: "ge",
  AMD: "am", AZN: "az", BYN: "by", MNT: "mn", IQD: "iq", LBP: "lb", CRC: "cr", GTQ: "gt", DOP: "do", UYU: "uy", PYG: "py",
  BOB: "bo", JMD: "jm", TTD: "tt", BSD: "bs", MOP: "mo", FJD: "fj", PGK: "pg", BND: "bn", MVR: "mv", RSD: "rs", ALL: "al",
  MKD: "mk", MDL: "md", BAM: "ba",
};

/** ISO country code used to show a currency's flag, or null when there isn't a sensible one. */
export function flagCountry(code: string): string | null {
  return FLAGS[code] ?? null;
}

export const flagUrl = (country: string) => `https://flagcdn.com/${country}.svg`;
