import type { DerivedRow, EntryRow } from "./types";
import { deriveRow, durationMinutes, fmtUsd, normalizeHHmm } from "./store";

export type MetricKey = "usd" | "tokens" | "usdPerHour" | "tokensPerHour" | "followers" | "hours";

export const METRIC_LABELS: Record<MetricKey, string> = {
  usd: "USD earned",
  tokens: "Tokens",
  usdPerHour: "USD / hour",
  tokensPerHour: "Tokens / hour",
  followers: "Follower change",
  hours: "Hours streamed",
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function toDerived(rows: EntryRow[]): DerivedRow[] {
  return rows.map(deriveRow);
}

export function rowsInRange(
  rows: EntryRow[],
  platformId: string | "all",
  start: string,
  end: string,
): EntryRow[] {
  return rows.filter(
    (r) =>
      (platformId === "all" || r.platformId === platformId) && r.date >= start && r.date <= end,
  );
}

function sortChrono(rows: DerivedRow[]): DerivedRow[] {
  return [...rows].sort((a, b) =>
    a.date === b.date
      ? (a.startTime ?? "").localeCompare(b.startTime ?? "")
      : a.date.localeCompare(b.date),
  );
}

export interface PlatformPeriodStats {
  platformId: string;
  sessionCount: number;
  totalUsd: number;
  /** Null when no session in range recorded a token figure at all (as opposed to 0 tokens). */
  totalTokens: number | null;
  totalMinutes: number;
  totalHours: number;
  /** Null when there's no duration data to divide by. */
  avgUsdPerHour: number | null;
  /** Null when there's no duration data, or no session recorded tokens. */
  avgTokensPerHour: number | null;
  followerStart: number | null;
  followerEnd: number | null;
  /** Null unless at least one session in range has both a start and end follower snapshot. */
  followerChange: number | null;
}

/** Real, stored-data-only stats for one platform over one date range. Never fabricates a figure. */
export function computePlatformStats(
  rows: EntryRow[],
  platformId: string,
  start: string,
  end: string,
): PlatformPeriodStats {
  const derived = sortChrono(toDerived(rowsInRange(rows, platformId, start, end)));

  const totalUsd = round2(derived.reduce((s, r) => s + r.usdValue, 0));
  const tokenRows = derived.filter((r) => r.tokens !== null && r.tokens !== undefined);
  const totalTokens =
    tokenRows.length > 0 ? tokenRows.reduce((s, r) => s + (r.tokens ?? 0), 0) : null;
  const totalMinutes = derived.reduce((s, r) => s + r.minutesValue, 0);
  const totalHours = round2(totalMinutes / 60);

  const avgUsdPerHour = totalHours > 0 ? round2(totalUsd / totalHours) : null;
  const avgTokensPerHour =
    totalHours > 0 && totalTokens !== null ? round2(totalTokens / totalHours) : null;

  const followerRows = derived.filter(
    (r) =>
      r.followersStart !== null &&
      r.followersStart !== undefined &&
      r.followersEnd !== null &&
      r.followersEnd !== undefined,
  );
  const followerStart = followerRows.length > 0 ? (followerRows[0]?.followersStart ?? null) : null;
  const followerEnd =
    followerRows.length > 0 ? (followerRows[followerRows.length - 1]?.followersEnd ?? null) : null;
  const followerChange =
    followerStart !== null && followerEnd !== null ? followerEnd - followerStart : null;

  return {
    platformId,
    sessionCount: derived.length,
    totalUsd,
    totalTokens,
    totalMinutes,
    totalHours,
    avgUsdPerHour,
    avgTokensPerHour,
    followerStart,
    followerEnd,
    followerChange,
  };
}

export type Trend = "up" | "down" | "flat" | "insufficient";

export interface MetricMovement {
  current: number | null;
  previous: number | null;
  /** Null when a percentage can't be meaningfully computed (e.g. previous was zero). */
  pctChange: number | null;
  trend: Trend;
}

const FLAT_THRESHOLD_PCT = 2;

function movement(current: number | null, previous: number | null): MetricMovement {
  if (current === null || previous === null) {
    return { current, previous, pctChange: null, trend: "insufficient" };
  }
  if (previous === 0) {
    if (current === 0) return { current, previous, pctChange: 0, trend: "flat" };
    return { current, previous, pctChange: null, trend: current > 0 ? "up" : "down" };
  }
  const pctChange = round2(((current - previous) / Math.abs(previous)) * 100);
  const trend: Trend =
    Math.abs(pctChange) < FLAT_THRESHOLD_PCT ? "flat" : pctChange > 0 ? "up" : "down";
  return { current, previous, pctChange, trend };
}

export interface PlatformMovement {
  platformId: string;
  usd: MetricMovement;
  tokens: MetricMovement;
  usdPerHour: MetricMovement;
  tokensPerHour: MetricMovement;
  followers: MetricMovement;
  hours: MetricMovement;
  /** True only when both the current AND the prior comparable period have at least one logged session. */
  hasEnoughData: boolean;
}

/** The immediately preceding period of the same length, for a like-for-like comparison. */
export function previousPeriod(start: string, end: string): { start: string; end: string } {
  // UTC-safe parsing, same fix and same reason as daysBetweenInclusive above.
  const s = new Date(start);
  const e = new Date(end);
  const spanDays = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  const prevEnd = new Date(s.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (spanDays - 1) * 86400000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { start: iso(prevStart), end: iso(prevEnd) };
}

export function computePlatformMovement(
  rows: EntryRow[],
  platformId: string,
  start: string,
  end: string,
): PlatformMovement {
  const cur = computePlatformStats(rows, platformId, start, end);
  const prevRange = previousPeriod(start, end);
  const prev = computePlatformStats(rows, platformId, prevRange.start, prevRange.end);
  const hasEnoughData = cur.sessionCount > 0 && prev.sessionCount > 0;
  return {
    platformId,
    usd: movement(cur.totalUsd, prev.totalUsd),
    tokens: movement(cur.totalTokens, prev.totalTokens),
    usdPerHour: movement(cur.avgUsdPerHour, prev.avgUsdPerHour),
    tokensPerHour: movement(cur.avgTokensPerHour, prev.avgTokensPerHour),
    followers: movement(cur.followerChange, prev.followerChange),
    hours: movement(cur.totalHours, prev.totalHours),
    hasEnoughData,
  };
}

/** Highest total USD earned in range among platforms with at least one session. Null if none have data. */
export function bestPerformingPlatform(stats: PlatformPeriodStats[]): string | null {
  const withData = stats.filter((s) => s.sessionCount > 0);
  if (withData.length === 0) return null;
  return withData.reduce((best, s) => (s.totalUsd > best.totalUsd ? s : best)).platformId;
}

/** Largest positive USD % change vs. the prior period. Requires real data on both sides. */
/**
 * Smallest dollar change worth calling an improvement or a decline. Anything
 * smaller is day-to-day noise and is not flagged either way.
 */
export const HIGHLIGHT_MIN_CHANGE_USD = 1;

/** A platform picked out on the Analytics page, together with the figures that justify the pick. */
export interface PlatformHighlight {
  platformId: string;
  /** USD earned in the selected period. */
  usd: number;
  /** USD earned in the previous period of equal length (improvement / decline only). */
  previousUsd?: number;
  /** usd − previousUsd, in dollars (improvement / decline only). */
  changeUsd?: number;
  /** Percentage change; null when the previous period was $0, i.e. the platform is new. */
  pctChange?: number | null;
}

/**
 * The three Analytics highlights, all measured the same way — USD earned in the
 * selected period against the previous period of the same length:
 *
 *  - best: the platform that earned the most this period;
 *  - improvement: the platform whose earnings rose the most in DOLLARS;
 *  - decline: the platform whose earnings fell the most in DOLLARS.
 *
 * Ranking improvement and decline in dollars (not percent) means a tiny platform
 * can't win on a few dollars' swing, and the two can never contradict each other
 * or the table. A platform that earned last period and nothing this period counts
 * as a decline of everything it earned; a platform with nothing last period counts
 * as an improvement of everything it earned.
 */
export function platformHighlights(
  stats: PlatformPeriodStats[],
  movements: PlatformMovement[],
): { best: PlatformHighlight | null; improvement: PlatformHighlight | null; decline: PlatformHighlight | null } {
  const earning = stats.filter((s) => s.sessionCount > 0 && s.totalUsd > 0);
  const top = earning.length > 0 ? earning.reduce((b, s) => (s.totalUsd > b.totalUsd ? s : b)) : null;

  const changes: Required<PlatformHighlight>[] = movements.map((m) => {
    const usd = m.usd.current ?? 0;
    const previousUsd = m.usd.previous ?? 0;
    return { platformId: m.platformId, usd, previousUsd, changeUsd: round2(usd - previousUsd), pctChange: m.usd.pctChange };
  });
  let improvement: PlatformHighlight | null = null;
  let decline: PlatformHighlight | null = null;
  for (const c of changes) {
    if (c.changeUsd >= HIGHLIGHT_MIN_CHANGE_USD && (!improvement || c.changeUsd > (improvement.changeUsd ?? 0))) improvement = c;
    if (c.changeUsd <= -HIGHLIGHT_MIN_CHANGE_USD && (!decline || c.changeUsd < (decline.changeUsd ?? 0))) decline = c;
  }
  return { best: top ? { platformId: top.platformId, usd: top.totalUsd } : null, improvement, decline };
}

export function strongestImprovement(movements: PlatformMovement[]): string | null {
  return platformHighlights([], movements).improvement?.platformId ?? null;
}

/** Largest negative USD % change vs. the prior period. Requires real data on both sides. */
export function biggestDecline(movements: PlatformMovement[]): string | null {
  return platformHighlights([], movements).decline?.platformId ?? null;
}

// ── Time-series bucketing for the historical chart ───────────────────────

export type BucketGranularity = "day" | "week" | "month";

function daysBetweenInclusive(start: string, end: string): string[] {
  const out: string[] = [];
  // Date-only strings parse as UTC midnight per spec (unlike "...T00:00:00",
  // which parses as LOCAL midnight) — matching store.tsx's shiftDateUTC
  // convention exactly, so a bucket for "2026-09-19" always stays labeled
  // "2026-09-19" regardless of the browser's timezone offset.
  let d = new Date(start);
  const endD = new Date(end);
  // Guard against a corrupt/reversed range running away.
  let safety = 0;
  while (d <= endD && safety < 3660) {
    out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86400000);
    safety += 1;
  }
  return out;
}

export function pickGranularity(start: string, end: string): BucketGranularity {
  const days = daysBetweenInclusive(start, end).length;
  if (days <= 45) return "day";
  if (days <= 210) return "week";
  return "month";
}

function bucketKeyFor(date: string, granularity: BucketGranularity): string {
  if (granularity === "day") return date;
  if (granularity === "month") return date.slice(0, 7);
  // UTC-safe, matching daysBetweenInclusive — a local-time parse here would
  // shift week-start boundaries by a day for any positive UTC-offset user.
  const d = new Date(date);
  const dow = d.getUTCDay() || 7; // Monday = 1 .. Sunday = 7
  d.setUTCDate(d.getUTCDate() - dow + 1);
  return d.toISOString().slice(0, 10);
}

function formatBucketLabel(key: string, granularity: BucketGranularity): string {
  if (granularity === "month") {
    const [y, m] = key.split("-").map(Number);
    return new Date(y ?? 2026, (m ?? 1) - 1, 1).toLocaleDateString("en-US", {
      month: "short",
      year: "2-digit",
    });
  }
  const d = new Date(`${key}T00:00:00`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

function generateBucketKeys(start: string, end: string, granularity: BucketGranularity): string[] {
  const days = daysBetweenInclusive(start, end);
  if (granularity === "day") return days;
  const keys = new Set<string>();
  days.forEach((d) => keys.add(bucketKeyFor(d, granularity)));
  return Array.from(keys);
}

function metricValueForGroup(group: DerivedRow[], metric: MetricKey): number | null {
  switch (metric) {
    case "usd":
      return round2(group.reduce((s, r) => s + r.usdValue, 0));
    case "tokens": {
      const t = group.filter((r) => r.tokens !== null && r.tokens !== undefined);
      return t.length > 0 ? t.reduce((s, r) => s + (r.tokens ?? 0), 0) : null;
    }
    case "hours":
      return round2(group.reduce((s, r) => s + r.minutesValue, 0) / 60);
    case "usdPerHour": {
      const hours = group.reduce((s, r) => s + r.minutesValue, 0) / 60;
      if (hours <= 0) return null;
      const usd = group.reduce((s, r) => s + r.usdValue, 0);
      return round2(usd / hours);
    }
    case "tokensPerHour": {
      const hours = group.reduce((s, r) => s + r.minutesValue, 0) / 60;
      const t = group.filter((r) => r.tokens !== null && r.tokens !== undefined);
      if (hours <= 0 || t.length === 0) return null;
      const tok = t.reduce((s, r) => s + (r.tokens ?? 0), 0);
      return round2(tok / hours);
    }
    case "followers": {
      const f = group.filter(
        (r) =>
          r.followersStart !== null &&
          r.followersStart !== undefined &&
          r.followersEnd !== null &&
          r.followersEnd !== undefined,
      );
      if (f.length === 0) return null;
      const firstStart = f[0]?.followersStart ?? null;
      const lastEnd = f[f.length - 1]?.followersEnd ?? null;
      return firstStart !== null && lastEnd !== null ? lastEnd - firstStart : null;
    }
    default:
      return null;
  }
}

export interface SeriesPoint {
  bucket: string;
  label: string;
  values: Record<string, number | null>;
}

/**
 * Builds one point per time bucket across the full range (including empty
 * buckets, so gaps in streaming show up as gaps rather than being skipped),
 * with each requested platform's real metric value for that bucket.
 */
export function buildTimeSeries(
  rows: EntryRow[],
  platformIds: string[],
  metric: MetricKey,
  start: string,
  end: string,
): { points: SeriesPoint[]; granularity: BucketGranularity } {
  const granularity = pickGranularity(start, end);
  const bucketKeys = generateBucketKeys(start, end, granularity);
  const points: Record<string, SeriesPoint> = {};
  bucketKeys.forEach((k) => {
    points[k] = { bucket: k, label: formatBucketLabel(k, granularity), values: {} };
  });

  for (const pid of platformIds) {
    const derived = sortChrono(toDerived(rowsInRange(rows, pid, start, end)));
    const byBucket = new Map<string, DerivedRow[]>();
    derived.forEach((r) => {
      const k = bucketKeyFor(r.date, granularity);
      const list = byBucket.get(k) ?? [];
      list.push(r);
      byBucket.set(k, list);
    });
    bucketKeys.forEach((k) => {
      const group = byBucket.get(k);
      const point = points[k];
      if (!point) return;
      point.values[pid] = group
        ? metricValueForGroup(group, metric)
        : metric === "tokens" ||
            metric === "followers" ||
            metric === "usdPerHour" ||
            metric === "tokensPerHour"
          ? null
          : 0;
    });
  }

  return {
    points: bucketKeys.map((k) => points[k]).filter((p): p is SeriesPoint => p !== undefined),
    granularity,
  };
}

export function earliestDate(rows: EntryRow[], fallback: string): string {
  if (rows.length === 0) return fallback;
  return rows.reduce((min, r) => (r.date < min ? r.date : min), rows[0]?.date ?? fallback);
}

// ── Earnings by day of week ────────────────────────────────

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/**
 * A weekday needs at least this many streaming days before it's allowed to
 * be called "best". With one or two nights behind a weekday's average, a
 * single lucky session can make it look like a pattern when it isn't.
 */
export const WEEKDAY_MIN_DAYS = 2;

export interface WeekdayDay {
  date: string;
  usd: number;
}

/** One platform's results on one day of the week. */
export interface WeekdayPlatformStat {
  platformId: string;
  /** Days this platform actually streamed on this weekday (its own count, not the combined one). */
  dayCount: number;
  totalUsd: number;
  /** Average USD per day THIS platform streamed on this weekday; null when it never did. */
  avgUsd: number | null;
  /** This platform's share of the weekday's combined earnings; null when the combined total is <= 0. */
  shareOfTotal: number | null;
}

export interface WeekdayStat {
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  name: string;
  /** Every streaming day behind this weekday's figures, newest first. */
  days: WeekdayDay[];
  dayCount: number;
  totalUsd: number;
  /** Average USD per streaming day (not per calendar day); null when there are none. */
  avgUsd: number | null;
  bestDay: WeekdayDay | null;
  /** Share of this weekday's total that came from its single best day; null when total <= 0. */
  topDayShare: number | null;
  /** Enough streaming days (>= WEEKDAY_MIN_DAYS) to trust the average. */
  reliable: boolean;
  /**
   * The same earnings split by platform — one entry per SELECTED platform, in
   * the order given, including platforms that didn't stream that weekday (so
   * every selected platform is always individually visible).
   */
  platforms: WeekdayPlatformStat[];
}

export interface WeekdayAnalysis {
  /** Always seven entries, Monday first. */
  stats: WeekdayStat[];
  /** Index of the highest-average reliable weekday, or null when it can't be called yet. */
  bestWeekday: number | null;
  /** Distinct streaming days across the whole period. */
  streamingDays: number;
  /** At least two weekdays have enough data to be compared against each other. */
  comparable: boolean;
}

/**
 * Weekday of a yyyy-mm-dd date string, Monday = 0. Date-only strings parse
 * as UTC midnight, and the UTC getter is used to match — the same
 * timezone-safe convention as the rest of this file — so a date's weekday
 * never shifts with the viewer's timezone.
 */
function weekdayIndex(date: string): number | null {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return (d.getUTCDay() + 6) % 7;
}

/**
 * Average USD earned per STREAMING day, for each day of the week.
 *
 * Follows the app's existing rules rather than inventing new ones:
 *  - A session belongs to its entry's `date`, wherever it ends (one that
 *    crosses midnight stays on its start date — exactly how the rest of the
 *    app already treats it), so no earnings are ever counted on two days.
 *  - Earnings are deriveRow().usdValue — the same figure the existing
 *    totals use. Payouts are a separate record and never enter this.
 *  - Entries from all selected platforms on one date are combined into one
 *    "streaming day", so the average means "a typical night's take".
 *  - A date only counts as a streaming day if something was actually
 *    recorded on it: earnings, or session time. Averaging over every
 *    calendar day instead would punish weekdays for nights off.
 */
export function computeWeekdayStats(
  rows: EntryRow[],
  platformIds: string[],
  start: string,
  end: string,
): WeekdayAnalysis {
  const ids = new Set(platformIds);
  const byDate = new Map<
    string,
    { usd: number; active: boolean; per: Map<string, { usd: number; active: boolean }> }
  >();

  for (const row of rows) {
    if (!ids.has(row.platformId) || row.date < start || row.date > end || row.isAdjustment) continue;
    const d = deriveRow(row);
    const cur = byDate.get(row.date) ?? { usd: 0, active: false, per: new Map() };
    cur.usd += d.usdValue;
    const worked = d.usdValue !== 0 || d.minutesValue > 0;
    if (worked) cur.active = true;
    const plat = cur.per.get(row.platformId) ?? { usd: 0, active: false };
    plat.usd += d.usdValue;
    if (worked) plat.active = true;
    cur.per.set(row.platformId, plat);
    byDate.set(row.date, cur);
  }

  const buckets: WeekdayDay[][] = WEEKDAY_NAMES.map(() => []);
  let streamingDays = 0;
  for (const [date, v] of byDate) {
    if (!v.active) continue;
    const idx = weekdayIndex(date);
    if (idx === null) continue;
    buckets[idx]?.push({ date, usd: round2(v.usd) });
    streamingDays += 1;
  }

  const stats: WeekdayStat[] = WEEKDAY_NAMES.map((name, weekday) => {
    const days = [...(buckets[weekday] ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));
    const dayCount = days.length;
    const totalUsd = round2(days.reduce((s, x) => s + x.usd, 0));
    const bestDay = days.reduce<WeekdayDay | null>(
      (best, x) => (best === null || x.usd > best.usd ? x : best),
      null,
    );
    // Platform split for this weekday. Uses the same streaming-day rule per
    // platform, so a platform's average is "per day IT streamed", and the
    // platforms' totals add up to the combined total above.
    const combinedRaw = days.reduce((sum, x) => sum + (byDate.get(x.date)?.usd ?? 0), 0);
    const platformStats: WeekdayPlatformStat[] = [...new Set(platformIds)].map((platformId) => {
      let pDays = 0;
      let pTotal = 0;
      for (const x of days) {
        const p = byDate.get(x.date)?.per.get(platformId);
        if (p && p.active) pDays += 1;
        if (p) pTotal += p.usd;
      }
      return {
        platformId,
        dayCount: pDays,
        totalUsd: round2(pTotal),
        avgUsd: pDays > 0 ? round2(pTotal / pDays) : null,
        shareOfTotal: combinedRaw > 0 ? pTotal / combinedRaw : null,
      };
    });
    return {
      weekday,
      name,
      days,
      dayCount,
      totalUsd,
      avgUsd: dayCount > 0 ? round2(totalUsd / dayCount) : null,
      bestDay,
      topDayShare: bestDay && totalUsd > 0 ? bestDay.usd / totalUsd : null,
      reliable: dayCount >= WEEKDAY_MIN_DAYS,
      platforms: platformStats,
    };
  });

  const reliable = stats.filter((s) => s.reliable && s.avgUsd !== null);
  const comparable = reliable.length >= 2;
  let bestWeekday: number | null = null;
  if (comparable) {
    const top = reliable.reduce((a, b) => ((b.avgUsd ?? 0) > (a.avgUsd ?? 0) ? b : a));
    if ((top.avgUsd ?? 0) > 0) bestWeekday = top.weekday;
  }

  return { stats, bestWeekday, streamingDays, comparable };
}

/**
 * The weekday a single platform earns the most on, or null when there isn't
 * enough history to say. Same standard as the combined "best day": a weekday
 * only qualifies with at least WEEKDAY_MIN_DAYS of that platform's own
 * streaming days, and at least two weekdays must qualify before one is named.
 */
export function bestWeekdayForPlatform(
  stats: WeekdayStat[],
  platformId: string,
): { weekday: number; name: string; avgUsd: number; dayCount: number } | null {
  const qualifying = stats
    .map((s) => ({ s, p: s.platforms.find((x) => x.platformId === platformId) }))
    .filter(
      (x): x is { s: WeekdayStat; p: WeekdayPlatformStat } =>
        x.p !== undefined && x.p.dayCount >= WEEKDAY_MIN_DAYS && x.p.avgUsd !== null,
    );
  if (qualifying.length < 2) return null;
  const top = qualifying.reduce((a, b) => ((b.p.avgUsd ?? 0) > (a.p.avgUsd ?? 0) ? b : a));
  if ((top.p.avgUsd ?? 0) <= 0) return null;
  return {
    weekday: top.s.weekday,
    name: top.s.name,
    avgUsd: top.p.avgUsd ?? 0,
    dayCount: top.p.dayCount,
  };
}

// ── Session-level performance analysis ─────────────────────
//
// Everything below is read-only analysis over existing entries. Nothing here
// changes, hides or re-values a record: flagged "exceptional" sessions stay
// in every actual total, and are only separated out for the *typical* view.

export const BAND_NAMES = ["Morning", "Lunchtime", "Afternoon", "Evening/night"] as const;
export type BandName = (typeof BAND_NAMES)[number];

/**
 * When each time-of-day band begins, in minutes after midnight. The last
 * band (Evening/night) runs on through midnight until Morning starts again.
 * Defaults: Morning 05:00, Lunchtime 11:00, Afternoon 14:00, Evening/night 18:00.
 */
export const DEFAULT_BAND_STARTS: readonly [number, number, number, number] = [300, 660, 840, 1080];

/** True when four band starts are strictly increasing and within one day. */
export function validBandStarts(starts: readonly number[]): boolean {
  if (starts.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const v = starts[i] as number;
    if (!Number.isFinite(v) || v < 0 || v >= 1440) return false;
    if (i > 0 && v <= (starts[i - 1] as number)) return false;
  }
  return true;
}

/** Minutes after midnight of a stored start time ("2200" or legacy "22:00"), or null. */
export function startMinutes(time?: string | null): number | null {
  if (!time) return null;
  const n = normalizeHHmm(time);
  if (!n) return null;
  return Number(n.slice(0, 2)) * 60 + Number(n.slice(2));
}

/** Which band a session START falls in — the same start-time rule the app already uses for time of day. */
export function classifyBand(startMin: number | null, starts: readonly number[]): BandName | null {
  if (startMin === null) return null;
  const [s0, s1, s2, s3] = starts as readonly [number, number, number, number];
  if (startMin >= s3 || startMin < s0) return "Evening/night";
  if (startMin >= s2) return "Afternoon";
  if (startMin >= s1) return "Lunchtime";
  return "Morning";
}

export interface PerfSession {
  id: string;
  date: string;
  /** 0 = Monday … 6 = Sunday, from the entry's own date (a session stays on its start date). */
  weekday: number;
  platformId: string;
  usd: number;
  /** Duration in minutes; null when the entry has no usable start/end time (e.g. an adjustment). */
  minutes: number | null;
  band: BandName | null;
  /** USD per hour for this session; null when it has no duration. */
  perHour: number | null;
  note: string;
}

/** One PerfSession per entry in range for the selected platforms. */
export function buildSessions(
  rows: EntryRow[],
  platformIds: string[],
  start: string,
  end: string,
  bandStarts: readonly number[] = DEFAULT_BAND_STARTS,
): PerfSession[] {
  const ids = new Set(platformIds);
  const out: PerfSession[] = [];
  for (const row of rows) {
    if (!ids.has(row.platformId) || row.date < start || row.date > end || row.isAdjustment) continue;
    const weekday = weekdayIndex(row.date);
    if (weekday === null) continue;
    const d = deriveRow(row);
    // Real recorded times win; a legacy manual duration is the only fallback.
    const timed = durationMinutes(row.startTime, row.endTime);
    const minutes = timed !== null && timed > 0 ? timed : row.minutes && row.minutes > 0 ? row.minutes : null;
    out.push({
      id: row.id,
      date: row.date,
      weekday,
      platformId: row.platformId,
      usd: d.usdValue,
      minutes,
      band: classifyBand(startMinutes(row.startTime), bandStarts),
      perHour: minutes ? d.usdValue / (minutes / 60) : null,
      note: row.note ?? "",
    });
  }
  return out;
}

// -- small, exact statistics helpers --

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? (v[mid] as number) : ((v[mid - 1] as number) + (v[mid] as number)) / 2;
}

/** Linear-interpolated quantile (q in 0..1), the same convention as most spreadsheets. */
export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (v[lo] as number) + ((v[hi] as number) - (v[lo] as number)) * (pos - lo);
}

// -- exceptional-session detection --

/** A session needs at least this many timed peers before anything is called exceptional. */
export const EXCEPTIONAL_MIN_SESSIONS = 8;
/** Modified z-score cut-off (Iglewicz & Hoaglin's standard 3.5). */
export const EXCEPTIONAL_Z = 3.5;

export interface ExceptionalResult {
  ids: Set<string>;
  median: number | null;
  mad: number | null;
  /** Sessions earning MORE than this are flagged; null when nothing can be flagged. */
  threshold: number | null;
  /** How many timed sessions the baseline was measured over. */
  sessionCount: number;
  /** False when there are too few sessions to flag anything responsibly. */
  reliable: boolean;
  /** Plain-English explanation of the rule actually applied. */
  rule: string;
}

/**
 * Flags unusually LARGE sessions using the median and the median absolute
 * deviation (MAD) — measures a single huge tip can't drag around the way it
 * drags an average. A session is flagged when its modified z-score exceeds
 * 3.5, i.e. when it earns more than  median + 3.5 × MAD ÷ 0.6745.
 * (If sessions are so uniform that MAD is zero, the interquartile range is
 * used instead: Q3 + 3 × IQR.) Only sessions with a recorded duration form
 * the baseline; flagging never changes any stored or summed value.
 */
export function detectExceptional(sessions: PerfSession[]): ExceptionalResult {
  const timed = sessions.filter((x) => x.minutes !== null);
  const values = timed.map((x) => x.usd);
  const med = median(values);
  const empty = (rule: string, mad: number | null): ExceptionalResult => ({
    ids: new Set(),
    median: med,
    mad,
    threshold: null,
    sessionCount: timed.length,
    reliable: false,
    rule,
  });
  if (timed.length < EXCEPTIONAL_MIN_SESSIONS || med === null) {
    return empty(
      `Needs at least ${EXCEPTIONAL_MIN_SESSIONS} timed sessions to flag anything reliably; ${timed.length} in this selection.`,
      null,
    );
  }
  const mad = median(values.map((v) => Math.abs(v - med))) ?? 0;
  let threshold: number | null = null;
  let rule: string;
  if (mad > 0) {
    threshold = med + (EXCEPTIONAL_Z * mad) / 0.6745;
    rule = "Flagged when a session earns far more than your usual sessions — a test that one big tip can't distort.";
  } else {
    const q1 = quantile(values, 0.25) ?? 0;
    const q3 = quantile(values, 0.75) ?? 0;
    if (q3 - q1 > 0) {
      threshold = q3 + 3 * (q3 - q1);
      rule = "Your sessions are very similar, so one is flagged only if it is far above the top of your usual range.";
    } else {
      return empty("Sessions are identical in value, so nothing stands out.", mad);
    }
  }
  const ids = new Set(timed.filter((x) => x.usd > (threshold as number)).map((x) => x.id));
  return { ids, median: med, mad, threshold, sessionCount: timed.length, reliable: true, rule };
}

// -- grouping --

export type Reliability = "none" | "very low" | "low" | "fair" | "reasonable";

export function reliabilityFor(sessionCount: number): Reliability {
  if (sessionCount === 0) return "none";
  if (sessionCount < 5) return "very low";
  if (sessionCount < 10) return "low";
  if (sessionCount < 20) return "fair";
  return "reasonable";
}

export interface GroupStat {
  key: string;
  label: string;
  /** Every entry, timed or not. Actual totals always use all of them. */
  entries: number;
  /** Entries with a recorded duration — the ones per-session and per-hour figures are built from. */
  sessions: number;
  untimed: number;
  /** Distinct dates with at least one entry. */
  days: number;
  totalUsd: number;
  avgPerDay: number | null;
  medianPerDay: number | null;
  avgPerSession: number | null;
  medianPerSession: number | null;
  q1PerSession: number | null;
  q3PerSession: number | null;
  hours: number;
  /** Timed earnings ÷ timed hours (actual, includes exceptional sessions). */
  usdPerHour: number | null;
  /** Median of the individual sessions' hourly rates — robust to one huge session. */
  typicalPerHour: number | null;
  exceptionalSessions: number;
  exceptionalUsd: number;
  /** Distinct dates the flagged sessions fall on: one = a one-off event, several = a repeating pattern. */
  exceptionalDates: number;
  /** Average per session if flagged sessions are set aside (a lens only — nothing is removed). */
  avgPerSessionTypical: number | null;
  reliability: Reliability;
}

export function groupSessions(
  sessions: PerfSession[],
  keyOf: (s: PerfSession) => string | null,
  labels: readonly string[],
  exceptionalIds: Set<string>,
): GroupStat[] {
  return labels.map((label, i) => {
    const key = String(i);
    const mine = sessions.filter((s) => keyOf(s) === key);
    const timed = mine.filter((s) => s.minutes !== null);
    const dayTotals = new Map<string, number>();
    for (const s of mine) dayTotals.set(s.date, (dayTotals.get(s.date) ?? 0) + s.usd);
    const dayVals = [...dayTotals.values()];
    const totalUsd = mine.reduce((a, s) => a + s.usd, 0);
    const timedUsd = timed.reduce((a, s) => a + s.usd, 0);
    const minutes = timed.reduce((a, s) => a + (s.minutes ?? 0), 0);
    const flagged = timed.filter((s) => exceptionalIds.has(s.id));
    const typicalTimed = timed.filter((s) => !exceptionalIds.has(s.id));
    const per = timed.map((s) => s.usd);
    return {
      key,
      label,
      entries: mine.length,
      sessions: timed.length,
      untimed: mine.length - timed.length,
      days: dayTotals.size,
      totalUsd: round2(totalUsd),
      avgPerDay: dayVals.length ? round2(totalUsd / dayVals.length) : null,
      medianPerDay: dayVals.length ? round2(median(dayVals) as number) : null,
      avgPerSession: timed.length ? round2(timedUsd / timed.length) : null,
      medianPerSession: timed.length ? round2(median(per) as number) : null,
      q1PerSession: timed.length ? round2(quantile(per, 0.25) as number) : null,
      q3PerSession: timed.length ? round2(quantile(per, 0.75) as number) : null,
      hours: round2(minutes / 60),
      usdPerHour: minutes > 0 ? round2(timedUsd / (minutes / 60)) : null,
      typicalPerHour: timed.length
        ? round2(median(timed.map((s) => s.perHour as number)) as number)
        : null,
      exceptionalSessions: flagged.length,
      exceptionalUsd: round2(flagged.reduce((a, s) => a + s.usd, 0)),
      exceptionalDates: new Set(flagged.map((s) => s.date)).size,
      avgPerSessionTypical: typicalTimed.length
        ? round2(typicalTimed.reduce((a, s) => a + s.usd, 0) / typicalTimed.length)
        : null,
      reliability: reliabilityFor(timed.length),
    };
  });
}

/** Minimum streaming days a group needs before it can be ranked best/worst on typical earnings. */
export const RANKING_MIN_DAYS = 3;

/**
 * Best and worst groups by TYPICAL earnings per day (the median of daily
 * totals), never by a total or a single big day. Only groups with at least
 * RANKING_MIN_DAYS days compete, and at least two must qualify.
 */
export function rankByTypical(stats: GroupStat[]): { best: GroupStat; worst: GroupStat } | null {
  const q = stats.filter((g) => g.days >= RANKING_MIN_DAYS && g.medianPerDay !== null);
  if (q.length < 2) return null;
  const best = q.reduce((a, b) => ((b.medianPerDay as number) > (a.medianPerDay as number) ? b : a));
  const worst = q.reduce((a, b) => ((b.medianPerDay as number) < (a.medianPerDay as number) ? b : a));
  return best.key === worst.key ? null : { best, worst };
}

// ── Graph pop-up total ─────────────────────────────────────

const POPUP_TOTAL_LABELS: Partial<Record<MetricKey, string>> = {
  usd: "Total earned",
  tokens: "Total tokens",
  hours: "Total hours",
  // followers deliberately absent: follower movement is only ever shown per platform
};

/**
 * The combined figure shown inside the earnings graph's hover/tap pop-up: the
 * plain sum of the per-platform figures the pop-up is listing for that point.
 *
 * It adds up exactly what the pop-up already shows — each platform's value
 * for the bucket, taken from the same series the lines are drawn from — so
 * it can never include a payout (payouts aren't in that data) and can't
 * double count (each platform appears once per point).
 *
 * Returns null where a total wouldn't mean anything:
 *  - per-hour rates can't be added across platforms;
 *  - with fewer than two platforms there's nothing to add up.
 */
export function popupTotal(
  metric: MetricKey,
  payload: ReadonlyArray<{ value?: unknown; type?: string | undefined }> | undefined,
): { label: string; text: string; value: number } | null {
  const label = POPUP_TOTAL_LABELS[metric];
  if (!label) return null;
  const items = (payload ?? []).filter((x) => x.type !== "none");
  if (items.length < 2) return null;
  const value = round2(
    items.reduce((sum, x) => sum + (typeof x.value === "number" && Number.isFinite(x.value) ? x.value : 0), 0),
  );
  const text = metric === "usd" ? fmtUsd(value) : metric === "hours" ? `${value.toLocaleString()} h` : value.toLocaleString();
  return { label, text, value };
}

// ── Date detail: pop-up extras and the session list ────────

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** What the graph pop-up shows for one bucket (day, week or month) beyond the per-platform earnings. */
export interface BucketMeta {
  /** Every entry in the bucket, timed or not. */
  entries: number;
  /** Entries with a recorded duration. */
  sessions: number;
  /** Their combined duration. */
  minutes: number;
  /** Sum of the token figures that were actually recorded; null when none were. */
  tokens: number | null;
  /** True when some entries earned money but have no token figure, so the token total is incomplete. */
  tokensPartial: boolean;
  /** True when part of the token total is an estimate (platforms entered by USD, where tokens are derived). */
  tokensApprox: boolean;
}

/** Duration of an entry in minutes: real start/end times first, a legacy manual duration only as a fallback. */
function entryMinutes(row: EntryRow): number | null {
  const timed = durationMinutes(row.startTime, row.endTime);
  if (timed !== null && timed > 0) return timed;
  return row.minutes && row.minutes > 0 ? row.minutes : null;
}

/**
 * Per-bucket session count, duration and tokens for the same selection and
 * range the graph is drawn from. Read-only: it adds nothing to any earnings
 * figure and uses the same bucket keys as buildTimeSeries.
 *
 * `usdPrimaryIds` are the platforms entered by USD, whose token figures are
 * derived estimates rather than platform-reported counts.
 */
export function computeBucketMeta(
  rows: EntryRow[],
  platformIds: string[],
  start: string,
  end: string,
  granularity: BucketGranularity,
  usdPrimaryIds: ReadonlySet<string> = new Set(),
): Map<string, BucketMeta> {
  const ids = new Set(platformIds);
  const out = new Map<string, BucketMeta>();
  for (const row of rows) {
    if (!ids.has(row.platformId) || row.date < start || row.date > end) continue;
    const key = bucketKeyFor(row.date, granularity);
    const m = out.get(key) ?? {
      entries: 0, sessions: 0, minutes: 0, tokens: null, tokensPartial: false, tokensApprox: false,
    };
    m.entries += 1;
    const mins = entryMinutes(row);
    if (mins !== null) {
      m.sessions += 1;
      m.minutes += mins;
    }
    if (row.tokens !== null && row.tokens !== undefined) {
      m.tokens = (m.tokens ?? 0) + row.tokens;
      if (usdPrimaryIds.has(row.platformId)) m.tokensApprox = true;
    } else if (deriveRow(row).usdValue !== 0) {
      m.tokensPartial = true;
    }
    out.set(key, m);
  }
  for (const m of out.values()) if (m.tokens !== null) m.tokens = round2(m.tokens);
  return out;
}

/** The entries behind one bucket of the graph, oldest first — what the session list shows. */
export function entriesInBucket(
  rows: EntryRow[],
  platformIds: string[],
  bucket: string,
  granularity: BucketGranularity,
): EntryRow[] {
  const ids = new Set(platformIds);
  return rows
    .filter((r) => ids.has(r.platformId) && bucketKeyFor(r.date, granularity) === bucket)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      const sa = normalizeHHmm(a.startTime ?? "") || "9999";
      const sb = normalizeHHmm(b.startTime ?? "") || "9999";
      if (sa !== sb) return sa < sb ? -1 : 1;
      return a.createdAt < b.createdAt ? -1 : 1;
    });
}

/** Full, unambiguous heading for a bucket: weekday + full date for a day. */
export function bucketHeading(
  bucket: string,
  granularity: BucketGranularity,
): { weekday: string | null; title: string } {
  if (granularity === "month") {
    const [y, m] = bucket.split("-");
    return { weekday: null, title: `${MONTH_NAMES[Number(m) - 1] ?? bucket} ${y}` };
  }
  const idx = weekdayIndex(bucket);
  const d = new Date(bucket);
  if (idx === null || Number.isNaN(d.getTime())) return { weekday: null, title: bucket };
  const full = `${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return granularity === "week"
    ? { weekday: null, title: `Week of ${WEEKDAY_NAMES[idx]} ${full}` }
    : { weekday: WEEKDAY_NAMES[idx] ?? null, title: full };
}

/**
 * Which graph point a click/tap landed on. The chart reports the position as
 * an index (or, failing that, the label); anything out of range returns null
 * so a click on empty space never selects a wrong date.
 */
export function pointIndexFromClick(
  state: unknown,
  labels: readonly string[],
): number | null {
  const s = state as { activeTooltipIndex?: unknown; activeLabel?: unknown } | null | undefined;
  const i = s?.activeTooltipIndex;
  if (typeof i === "number" && Number.isInteger(i) && i >= 0 && i < labels.length) return i;
  if (typeof s?.activeLabel === "string") {
    const j = labels.indexOf(s.activeLabel);
    if (j >= 0) return j;
  }
  return null;
}

// ── Weekly earnings & platform share ───────────────────────
//
// Both count ACTUAL recorded session earnings only. Payouts live in a
// separate table and never appear here; opening balances are a platform
// setting, not an entry; and entries marked as balance adjustments (catch-up
// or correction entries) are left out. Nothing is rewritten or removed — the
// adjustments stay in the financial records.

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number) =>
  new Date(new Date(date).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Today's calendar date in the Philippines (yyyy-mm-dd), whatever timezone the device is set to. */
export function todayPH(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export interface IsoWeek {
  isoYear: number;
  isoWeek: number;
  /** The Monday of the week, yyyy-mm-dd. */
  start: string;
  /** The Sunday of the week, yyyy-mm-dd. */
  end: string;
}

/**
 * ISO 8601 week of a yyyy-mm-dd date: weeks run Monday–Sunday and belong to
 * the year that contains their Thursday, so the last days of December can be
 * week 1 of the next year (and early January week 52/53 of the last).
 */
export function isoWeekOf(date: string): IsoWeek | null {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(d.getTime() - dow * DAY_MS);
  const thursday = new Date(monday.getTime() + 3 * DAY_MS);
  const isoYear = thursday.getUTCFullYear();
  const dayIndex = Math.round((thursday.getTime() - Date.UTC(isoYear, 0, 1)) / DAY_MS);
  const start = monday.toISOString().slice(0, 10);
  return { isoYear, isoWeek: Math.floor(dayIndex / 7) + 1, start, end: addDays(start, 6) };
}

export interface WeekDay {
  date: string;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  usd: number;
}

export interface WeekBucket extends IsoWeek {
  /** Total of the seven daily figures below — what you'd get adding them up by hand. */
  usd: number;
  days: WeekDay[];
  /** Days in the week that actually have earnings recorded. */
  streamingDays: number;
  /** The current (not yet finished) week, by Philippine date. */
  inProgress: boolean;
}

/**
 * Actual USD earned in each calendar week, oldest first, from the first week
 * with any earnings through the current week. Weeks with nothing recorded are
 * kept as $0 so a quiet week shows up as a quiet week, not as a gap.
 */
export function computeWeeklyEarnings(
  rows: EntryRow[],
  platformIds: string[],
  today: string,
): WeekBucket[] {
  const ids = new Set(platformIds);
  const perDate = new Map<string, number>();
  for (const row of rows) {
    if (!ids.has(row.platformId) || row.isAdjustment) continue;
    perDate.set(row.date, (perDate.get(row.date) ?? 0) + deriveRow(row).usdValue);
  }
  const dates = [...perDate.keys()].filter((d) => isoWeekOf(d) !== null).sort();
  if (dates.length === 0) return [];

  const first = (isoWeekOf(dates[0] as string) as IsoWeek).start;
  const lastData = (isoWeekOf(dates[dates.length - 1] as string) as IsoWeek).start;
  const current = isoWeekOf(today)?.start ?? lastData;
  const last = current > lastData ? current : lastData;

  const weeks: WeekBucket[] = [];
  for (let start = first; start <= last; start = addDays(start, 7)) {
    const w = isoWeekOf(start) as IsoWeek;
    const days: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(start, i);
      return { date, weekday: i, usd: round2(perDate.get(date) ?? 0) };
    });
    weeks.push({
      ...w,
      days,
      usd: round2(days.reduce((sum, x) => sum + x.usd, 0)),
      streamingDays: days.filter((x) => perDate.has(x.date)).length,
      inProgress: today >= w.start && today <= w.end,
    });
  }
  return weeks;
}

/** This week against the one before it. Percentage is null when last week earned nothing to compare with. */
export function compareWeeks(
  current: WeekBucket,
  previous: WeekBucket | undefined,
): { diffUsd: number; pct: number | null } | null {
  if (!previous) return null;
  const diffUsd = round2(current.usd - previous.usd);
  return { diffUsd, pct: previous.usd > 0 ? round1((diffUsd / previous.usd) * 100) : null };
}

export interface PlatformShare {
  platformId: string;
  usd: number;
  /** Share of the combined earnings of the platforms that earned something, to one decimal. */
  pct: number;
}

/**
 * Each platform's contribution to actual earnings in a date range. Only
 * platforms that earned something become part of the whole, so a platform
 * with nothing in the period can't distort the picture; those are returned
 * separately so they can still be listed.
 */
export function computePlatformShares(
  rows: EntryRow[],
  platformIds: string[],
  start: string,
  end: string,
): { shares: PlatformShare[]; total: number; noEarnings: string[] } {
  const totals = new Map<string, number>(platformIds.map((id) => [id, 0]));
  for (const row of rows) {
    if (!totals.has(row.platformId) || row.isAdjustment || row.date < start || row.date > end) continue;
    totals.set(row.platformId, (totals.get(row.platformId) ?? 0) + deriveRow(row).usdValue);
  }
  const earning = [...totals.entries()]
    .map(([platformId, usd]) => ({ platformId, usd: round2(usd) }))
    .filter((x) => x.usd > 0)
    .sort((a, b) => b.usd - a.usd);
  const total = round2(earning.reduce((sum, x) => sum + x.usd, 0));
  return {
    shares: earning.map((x) => ({ ...x, pct: total > 0 ? round1((x.usd / total) * 100) : 0 })),
    total,
    noEarnings: platformIds.filter((id) => !earning.some((x) => x.platformId === id)),
  };
}

/**
 * Entries whose note reads like an opening balance or catch-up but which
 * haven't been marked as adjustments. This only ever WARNS — nothing is
 * excluded because of a note; the marker column is the single source of truth.
 * Only entries that carry money matter: the warning exists to catch amounts
 * that could inflate the graphs, and a $0 note can't.
 */
export function suspectedCatchUps(
  rows: EntryRow[],
  platformIds: string[],
): { count: number; usd: number; dates: string[] } {
  const ids = new Set(platformIds);
  const hits = rows.filter(
    (r) =>
      ids.has(r.platformId) &&
      !r.isAdjustment &&
      /opening\s*balance|catch[-\s]?up|reconcil/i.test(r.note ?? "") &&
      deriveRow(r).usdValue !== 0,
  );
  return {
    count: hits.length,
    usd: round2(hits.reduce((sum, r) => sum + deriveRow(r).usdValue, 0)),
    dates: [...new Set(hits.map((r) => r.date))].sort(),
  };
}
