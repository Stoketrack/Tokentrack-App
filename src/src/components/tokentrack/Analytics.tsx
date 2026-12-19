import { useMemo, useState } from "react";
import {
  ReferenceLine, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, Minus, TrendingUp, ChevronDown } from "lucide-react";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { TrendBadge } from "@/components/tokentrack/TrendBadge";
import { cn } from "@/lib/utils";
import { PerformanceAnalytics } from "@/components/tokentrack/PerformanceAnalytics";
import { PlatformEarnings, WeeklyEarnings } from "@/components/tokentrack/EarningsGraphs";
import { ForexConverter } from "@/components/tokentrack/ForexConverter";
import { DayDetail } from "@/components/tokentrack/DayDetail";
import type { EntryRow } from "@/lib/tokentrack/types";
import {
  buildTimeSeries,
  computePlatformMovement,
  computePlatformStats,
  bestWeekdayForPlatform,
  bucketHeading,
  computeBucketMeta,
  entriesInBucket,
  pointIndexFromClick,
  type BucketGranularity,
  type BucketMeta,
  computeWeekdayStats,
  popupTotal,
  earliestDate,
  METRIC_LABELS,
  platformHighlights,
  previousPeriod,
  type PlatformHighlight,
  type MetricKey,
  type WeekdayStat,
} from "@/lib/tokentrack/analytics";
import {
  fmtHours,
  fmtNum,
  fmtPhp,
  fmtUsd,
  OPENING_DATE,
  todayISO,
  useTokenTrack,
} from "@/lib/tokentrack/store";

type RangePreset = "7d" | "30d" | "90d" | "month" | "all" | "custom";

const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "month", label: "This month" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom" },
];

const METRIC_KEYS: MetricKey[] = [
  "usd",
  "tokens",
  "usdPerHour",
  "tokensPerHour",
  "followers",
  "hours",
];

/** Distinct chart-line colors — platform.accent is currently the same value for every platform, so lines are told apart here instead. */
const LINE_COLORS = ["#f59e0b", "#38bdf8", "#a78bfa", "#34d399", "#fb7185", "#facc15"];

function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`;
}

function FxWidget() {
  const { usdPhpRate, usdPhpRatePrevious, rateIsLive, rateUpdatedAt } = useTokenTrack();
  const diff = usdPhpRatePrevious !== null ? usdPhpRate - usdPhpRatePrevious : null;

  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3">
      <p className="label-micro">Live USD → PHP</p>
      <div className="mt-1 flex items-baseline gap-2">
        <p className="numeric text-2xl font-semibold leading-none">{fmtPhp(usdPhpRate)}</p>
        <span className="text-xs text-muted-foreground">per {fmtUsd(1)}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        {diff === null ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Minus className="size-2.5" /> Movement shows after the next hourly refresh
          </span>
        ) : Math.abs(diff) < 0.005 ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Minus className="size-2.5" /> Flat since last update
          </span>
        ) : (
          <span
            className={
              diff > 0
                ? "inline-flex items-center gap-1 text-[10px] font-medium text-emerald-400"
                : "inline-flex items-center gap-1 text-[10px] font-medium text-destructive"
            }
          >
            {diff > 0 ? <ArrowUp className="size-2.5" /> : <ArrowDown className="size-2.5" />}
            {diff > 0 ? "+" : ""}
            {diff.toFixed(2)} PHP since last update
          </span>
        )}
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        {rateIsLive
          ? `Live · updated ${rateUpdatedAt ? new Date(rateUpdatedAt).toLocaleTimeString() : "—"}`
          : "Fetching live rate…"}
      </p>
    </div>
  );
}

/** Follower change for each platform on its own — never added across platforms, since they're different audiences. */
function FollowerMovement({
  stats,
  labels,
}: {
  stats: { platformId: string; followerChange: number | null }[];
  labels: Record<string, { short: string; full: string }>;
}) {
  if (stats.length === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-panel px-3 py-2">
      <p className="label-micro mb-1.5">Follower movement by platform</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {stats.map((x) => (
          <li key={x.platformId} className="flex items-baseline gap-1.5">
            <span className="font-semibold">{labels[x.platformId]?.short ?? x.platformId}</span>
            <span
              className={cn(
                "numeric",
                x.followerChange === null || x.followerChange === 0
                  ? "text-muted-foreground"
                  : x.followerChange > 0
                    ? "text-emerald-400"
                    : "text-token",
              )}
            >
              {x.followerChange === null ? "—" : `${x.followerChange > 0 ? "+" : ""}${x.followerChange.toLocaleString("en-US")}`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The currency converter's home on the Analytics page: a collapsible section, open by default. */
function ForexSection() {
  const [open, setOpen] = useState(true);
  return (
    <div className="rounded-lg border border-border bg-panel">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
      >
        <span className="label-micro">Currency Exchange — Forex Converter</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-border p-4">
          <ForexConverter />
        </div>
      )}
    </div>
  );
}

const labelsFrom = (platforms: { id: string; name: string; displayName?: string | null }[]) =>
  Object.fromEntries(
    platforms.map((p) => [p.id, { short: p.displayName?.trim() || p.name, full: p.name }]),
  );

const popupDuration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
};

type PopupItem = { value?: unknown; type?: string | undefined; payload?: unknown };

/**
 * Content for the top of the earnings graph's pop-up, all inside the same box:
 * the weekday and full date, the combined total, then how many sessions and how
 * long was streamed, and the tokens recorded. The per-platform rows underneath
 * are untouched. Exported so it can be tested on its own.
 */
export const popupLabel =
  (metric: MetricKey, granularity: string) =>
  (value: React.ReactNode, payload: ReadonlyArray<PopupItem>) => {
    const row = payload?.[0]?.payload as { __bucket?: string; __meta?: BucketMeta } | undefined;
    const heading = row?.__bucket ? bucketHeading(row.__bucket, granularity as BucketGranularity) : null;
    const meta = row?.__meta;
    const total = popupTotal(metric, payload);
    // With a single platform the shared tooltip nests this label inside that
    // platform's row, so keep it to one compact line there.
    if (!total) {
      if (!heading) return value;
      return `${heading.weekday ? `${heading.weekday} ` : ""}${heading.title}`;
    }
    return (
      <div className="space-y-1.5">
        {heading ? (
          <div>
            {heading.weekday && (
              <span className="mr-1.5 text-[11px] font-bold uppercase tracking-wider">{heading.weekday}</span>
            )}
            <span>{heading.title}</span>
          </div>
        ) : (
          <div>{value}</div>
        )}
        <div className="flex items-baseline justify-between gap-4 border-b border-border/50 pb-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {total.label}
            {granularity !== "day" ? ` · ${granularity}` : ""}
          </span>
          <span className="numeric text-sm font-bold text-foreground">{total.text}</span>
        </div>
        {meta && (
          <div className="space-y-0.5 text-[11px] font-normal text-muted-foreground">
            <div>
              {meta.sessions > 0
                ? `${meta.sessions} ${meta.sessions === 1 ? "session" : "sessions"} · ${popupDuration(meta.minutes)} streamed`
                : "No timed session recorded"}
              {meta.entries > meta.sessions && meta.sessions > 0 ? ` · +${meta.entries - meta.sessions} untimed` : ""}
            </div>
            {meta.tokens !== null && (
              <div>
                Tokens {meta.tokensApprox ? "≈ " : ""}
                {fmtNum(meta.tokens)}
                {meta.tokensPartial ? " (partial — some entries have no token figure)" : ""}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Formats a yyyy-mm-dd date in UTC, matching how analytics.ts reads dates, so
// the label can never drift a day with the viewer's timezone.
const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });

/** Below this many streaming days, even a qualifying weekday is only an early indication. */
const EARLY_INDICATION_DAYS = 4;

type PlatformLabels = Record<string, { short: string; full: string }>;

/** Every selected platform's results on one weekday — streamed or not — so each is individually identifiable. */
function PlatformBreakdown({ stat, labels }: { stat: WeekdayStat; labels: PlatformLabels }) {
  // Platforms that streamed first, biggest earner at the top; the rest stay listed, dimmed.
  const ordered = [...stat.platforms].sort(
    (a, b) => Number(b.dayCount > 0) - Number(a.dayCount > 0) || b.totalUsd - a.totalUsd,
  );
  const topId = ordered.find((p) => p.totalUsd > 0)?.platformId;
  return (
    <div className="mt-2.5">
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        By platform
      </p>
      <ul className="space-y-1">
        {ordered.map((p) => {
          const label = labels[p.platformId] ?? { short: p.platformId, full: p.platformId };
          const streamed = p.dayCount > 0;
          const isTop = p.platformId === topId;
          const share =
            p.shareOfTotal !== null ? Math.max(0, Math.min(1, p.shareOfTotal)) : 0;
          return (
            <li
              key={p.platformId}
              className={cn("rounded border border-border/60 px-2 py-1.5", !streamed && "opacity-50")}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-foreground">{label.short}</span>{" "}
                  <span className="text-muted-foreground">{label.full}</span>
                  {isTop && (
                    <span className="ml-1.5 rounded bg-emerald-500/15 px-1 py-px text-[9px] font-bold uppercase text-emerald-400">
                      Top
                    </span>
                  )}
                </span>
                <span className="numeric shrink-0 font-semibold text-foreground">
                  {streamed ? fmtUsd(p.totalUsd) : "—"}
                </span>
              </div>
              {streamed ? (
                <div className="mt-1 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-sm bg-secondary/60">
                    <div
                      className={cn("h-full rounded-sm", isTop ? "bg-emerald-400" : "bg-muted-foreground/50")}
                      style={{ width: `${share * 100}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {p.shareOfTotal !== null ? `${Math.round(p.shareOfTotal * 100)}% · ` : ""}avg{" "}
                    {fmtUsd(p.avgUsd ?? 0)} over {plural(p.dayCount, "day")}
                  </span>
                </div>
              ) : (
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Didn't stream on a {stat.name} in this period
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One line per selected platform: the weekday it earns the most on, if there's enough history to say. */
function PlatformBestDays({
  stats,
  platformIds,
  labels,
}: {
  stats: WeekdayStat[];
  platformIds: string[];
  labels: PlatformLabels;
}) {
  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Each platform's best day
      </p>
      <ul className="grid gap-1 sm:grid-cols-2">
        {platformIds.map((id) => {
          const label = labels[id] ?? { short: id, full: id };
          const best = bestWeekdayForPlatform(stats, id);
          return (
            <li
              key={id}
              className="flex items-baseline justify-between gap-2 rounded border border-border/60 px-2 py-1 text-[11px]"
            >
              <span className="min-w-0 truncate">
                <span className="font-semibold text-foreground">{label.short}</span>{" "}
                <span className="text-muted-foreground">{label.full}</span>
              </span>
              {best ? (
                <span className="shrink-0 text-right">
                  <span className="font-semibold text-emerald-400">{best.name}</span>{" "}
                  <span className="numeric text-foreground">{fmtUsd(best.avgUsd)}</span>
                  <span className="text-muted-foreground"> avg · {best.dayCount}d</span>
                </span>
              ) : (
                <span className="shrink-0 text-muted-foreground">not enough history yet</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function WeekdayEarnings({
  rows,
  selectedIds,
  start,
  end,
  platformLabels,
}: {
  rows: EntryRow[];
  selectedIds: string[];
  start: string;
  end: string;
  platformLabels: PlatformLabels;
}) {
  const [openDay, setOpenDay] = useState<number | null>(null);
  const { stats, bestWeekday, comparable, streamingDays } = useMemo(
    () => computeWeekdayStats(rows, selectedIds, start, end),
    [rows, selectedIds, start, end],
  );
  const maxAvg = Math.max(0, ...stats.map((s) => s.avgUsd ?? 0));
  const best: WeekdayStat | undefined = bestWeekday !== null ? stats[bestWeekday] : undefined;

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="label-micro">Earnings by day of week</p>
        <p className="text-[10px] text-muted-foreground">
          Average per streaming day · {start} → {end}
        </p>
      </div>

      {streamingDays === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          No streaming days recorded for this range/platform selection yet.
        </p>
      ) : (
        <>
          {best ? (
            <div className="mb-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              <p>
              <span className="font-semibold">Best day: {best.name}</span> —{" "}
              <span className="numeric font-semibold">{fmtUsd(best.avgUsd ?? 0)}</span> average
              across {plural(best.dayCount, "streaming day")}
              {best.dayCount < EARLY_INDICATION_DAYS && (
                <span className="text-emerald-400/80">
                  {" "}
                  · early indication only, based on {best.dayCount} days
                </span>
              )}
              </p>
              {best.dayCount >= 3 && best.topDayShare !== null && best.topDayShare > 0.5 && best.bestDay && (
                <p className="mt-1 text-amber-400">
                  Caution: {Math.round(best.topDayShare * 100)}% of {best.name}'s total came from a
                  single day ({shortDate(best.bestDay.date)}). Tap {best.name} below to see whether
                  it's consistently strong or just that one day.
                </p>
              )}
            </div>
          ) : (
            <p className="mb-3 rounded-md border border-border bg-console/40 px-3 py-2 text-xs text-muted-foreground">
              {comparable
                ? "No weekday has a positive average in this period yet."
                : "Not enough history to name a best day yet — each weekday needs at least 2 streaming days, and at least 2 weekdays need to qualify. The bars below show what's recorded so far."}
            </p>
          )}

          <ul className="space-y-0.5">
            {stats.map((s) => {
              const isBest = s.weekday === bestWeekday;
              const open = openDay === s.weekday;
              const width =
                maxAvg > 0 && s.avgUsd !== null && s.avgUsd > 0
                  ? Math.max((s.avgUsd / maxAvg) * 78, 2)
                  : 0;
              return (
                <li key={s.weekday}>
                  <button
                    type="button"
                    onClick={() => setOpenDay(open ? null : s.weekday)}
                    aria-expanded={open}
                    className="w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-secondary/40"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          "w-20 shrink-0 text-xs font-medium sm:w-24",
                          isBest ? "text-emerald-400" : "text-foreground",
                        )}
                      >
                        {s.name}
                      </span>
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {s.avgUsd === null ? (
                          <span className="text-[11px] text-muted-foreground">
                            No streams recorded
                          </span>
                        ) : (
                          <>
                            <div
                              className={cn(
                                "h-5 rounded-sm",
                                isBest ? "bg-emerald-400" : "bg-muted-foreground/40",
                              )}
                              style={{ width: `${width}%` }}
                            />
                            <span
                              className={cn(
                                "numeric shrink-0 text-xs font-semibold",
                                isBest ? "text-emerald-400" : "text-foreground",
                              )}
                            >
                              {fmtUsd(s.avgUsd)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    {s.avgUsd !== null && (
                      <p className="ml-[5.75rem] mt-0.5 text-[10px] text-muted-foreground sm:ml-[6.75rem]">
                        {plural(s.dayCount, "day")} · {fmtUsd(s.totalUsd)} total
                        {!s.reliable && " · low sample"}
                      </p>
                    )}
                  </button>

                  {open && (
                    <div className="mx-2 mb-2 rounded-md border border-border bg-console/40 p-2.5 text-[11px]">
                      {s.dayCount === 0 || s.bestDay === null ? (
                        <p className="text-muted-foreground">
                          No {s.name}s with recorded streaming in this period.
                        </p>
                      ) : (
                        <>
                          <p className="text-muted-foreground">
                            {plural(s.dayCount, "streaming day")} · total{" "}
                            <span className="numeric font-semibold text-foreground">
                              {fmtUsd(s.totalUsd)}
                            </span>{" "}
                            · best single day{" "}
                            <span className="numeric font-semibold text-foreground">
                              {fmtUsd(s.bestDay.usd)}
                            </span>{" "}
                            ({shortDate(s.bestDay.date)})
                          </p>
                          {!s.reliable && (
                            <p className="mt-1 text-amber-400">
                              Only {plural(s.dayCount, "streaming day")} — too few to treat this
                              average as a pattern.
                            </p>
                          )}
                          {s.reliable &&
                            s.dayCount >= 3 &&
                            s.topDayShare !== null &&
                            s.topDayShare > 0.5 && (
                              <p className="mt-1 text-amber-400">
                                {Math.round(s.topDayShare * 100)}% of this total came from one day (
                                {shortDate(s.bestDay.date)}) — the average may be flattering.
                              </p>
                            )}
                          <PlatformBreakdown stat={s} labels={platformLabels} />
                          <p className="mb-1 mt-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Individual days (all selected platforms combined)
                          </p>
                          <ul className="max-h-40 space-y-0.5 overflow-y-auto pr-1">
                            {s.days.map((d) => (
                              <li key={d.date} className="flex justify-between text-muted-foreground">
                                <span>{shortDate(d.date)}</span>
                                <span className="numeric text-foreground">{fmtUsd(d.usd)}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <PlatformBestDays stats={stats} platformIds={selectedIds} labels={platformLabels} />

          <p className="mt-2 text-[10px] text-muted-foreground">
            Averaged over days you actually streamed, not every calendar day — nights off aren't
            counted. Tap a day to see what's behind its figure.
          </p>
        </>
      )}
    </div>
  );
}

export function Analytics() {
  const { platforms, rows } = useTokenTrack();
  const today = todayISO();
  const dataEarliest = useMemo(() => earliestDate(rows, OPENING_DATE), [rows]);

  const [preset, setPreset] = useState<RangePreset>("30d");
  const [customStart, setCustomStart] = useState(shiftDate(today, -30));
  const [customEnd, setCustomEnd] = useState(today);
  const [metric, setMetric] = useState<MetricKey>("usd");
  const [selected, setSelected] = useState<string[] | null>(null); // null = "not touched yet" -> default selection

  const selectedIds = selected ?? platforms.filter((p) => p.status === "active").map((p) => p.id);

  const { start, end } = useMemo(() => {
    switch (preset) {
      case "7d":
        return { start: shiftDate(today, -6), end: today };
      case "30d":
        return { start: shiftDate(today, -29), end: today };
      case "90d":
        return { start: shiftDate(today, -89), end: today };
      case "month":
        return { start: monthStart(today), end: today };
      case "all":
        return { start: dataEarliest, end: today };
      case "custom":
        return { start: customStart, end: customEnd };
      default:
        return { start: shiftDate(today, -29), end: today };
    }
  }, [preset, today, dataEarliest, customStart, customEnd]);

  const statsByPlatform = useMemo(
    () => platforms.map((p) => computePlatformStats(rows, p.id, start, end)),
    [platforms, rows, start, end],
  );
  const movementByPlatform = useMemo(
    () => platforms.map((p) => computePlatformMovement(rows, p.id, start, end)),
    [platforms, rows, start, end],
  );

  // Opening balances and catch-up corrections are not earnings, so the highlights ignore any entry
  // marked as a balance adjustment (they stay in the table and in every financial total).
  const highlights = useMemo(() => {
    const earningRows = rows.filter((r) => !r.isAdjustment);
    const shown = platforms.filter((p) => selectedIds.includes(p.id));
    return platformHighlights(
      shown.map((p) => computePlatformStats(earningRows, p.id, start, end)),
      shown.map((p) => computePlatformMovement(earningRows, p.id, start, end)),
    );
  }, [rows, platforms, selectedIds, start, end]);
  // yyyy-mm-dd strings parse as UTC midnight, so this is an exact whole-day count.
  const periodDays = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  const prevRange = previousPeriod(start, end);
  const bestId = highlights.best?.platformId ?? null;
  const improvingId = highlights.improvement?.platformId ?? null;
  const decliningId = highlights.decline?.platformId ?? null;
  const platformName = (id: string | null) =>
    id
      ? (platforms.find((p) => p.id === id)?.displayName ??
        platforms.find((p) => p.id === id)?.name ??
        id)
      : "—";

  const combined = useMemo(() => {
    const inSel = statsByPlatform.filter((s) => selectedIds.includes(s.platformId));
    const totalUsd = inSel.reduce((s, x) => s + x.totalUsd, 0);
    const totalHours = inSel.reduce((s, x) => s + x.totalHours, 0);
    const avgUsdPerHour = totalHours > 0 ? totalUsd / totalHours : null;
    return { totalUsd, totalHours, avgUsdPerHour };
  }, [statsByPlatform, selectedIds]);

  const { points: seriesPoints, granularity } = useMemo(
    () => buildTimeSeries(rows, selectedIds, metric, start, end),
    [rows, selectedIds, metric, start, end],
  );

  // Platforms entered by USD: their token figures are estimates, so the pop-up marks them "≈".
  const usdPrimaryIds = useMemo(
    () => new Set(platforms.filter((p) => p.inputMode === "usd").map((p) => p.id)),
    [platforms],
  );
  const bucketMeta = useMemo(
    () => computeBucketMeta(rows, selectedIds, start, end, granularity, usdPrimaryIds),
    [rows, selectedIds, start, end, granularity, usdPrimaryIds],
  );
  // __bucket / __meta ride along on each point for the pop-up; only the platform keys are drawn.
  const chartData = useMemo(
    () =>
      seriesPoints.map((p) => ({
        label: p.label,
        ...p.values,
        __bucket: p.bucket,
        __meta: bucketMeta.get(p.bucket),
      })),
    [seriesPoints, bucketMeta],
  );
  const [selectedBucket, setSelectedBucket] = useState<string | null>(null);
  const selIndex = selectedBucket ? seriesPoints.findIndex((p) => p.bucket === selectedBucket) : -1;
  const selPoint = selIndex >= 0 ? seriesPoints[selIndex] : undefined;

  // A trailing moving average across all selected platforms combined, for
  // the growth-trend chart below. This answers "is the amount coming in
  // each day trending higher over time" — a cumulative running total can't
  // answer that, since it always climbs regardless of whether the daily
  // rate is improving, flat, or shrinking; a moving average smooths out
  // day-to-day noise so the underlying trend becomes visible.
  // Only meaningful for quantities that can be combined across platforms
  // by simple addition (USD, tokens, hours, follower change) — a per-hour
  // rate can't be summed across platforms that way.
  const isCumulativeMetric =
    metric === "usd" || metric === "tokens" || metric === "hours";

  const TREND_WINDOW = 7;

  const cumulativeData = useMemo(() => {
    const dayTotals = seriesPoints.map((p) =>
      selectedIds.reduce((sum, id) => sum + (p.values[id] ?? 0), 0),
    );
    return seriesPoints.map((p, i) => {
      const windowStart = Math.max(0, i - (TREND_WINDOW - 1));
      const window = dayTotals.slice(windowStart, i + 1);
      const average = window.reduce((s, v) => s + v, 0) / window.length;
      return { label: p.label, average: Math.round(average * 100) / 100 };
    });
  }, [seriesPoints, selectedIds]);

  const chartConfig = useMemo(() => {
    const cfg: ChartConfig = {};
    selectedIds.forEach((id, i) => {
      const p = platforms.find((pl) => pl.id === id);
      cfg[id] = {
        label: p?.displayName?.trim() || p?.name || id,
        color: LINE_COLORS[i % LINE_COLORS.length] ?? "#94a3b8",
      };
    });
    return cfg;
  }, [selectedIds, platforms]);

  const cumulativeChartConfig = useMemo<ChartConfig>(
    () => ({
      average: { label: `${TREND_WINDOW}-day average, all selected platforms combined`, color: "#34d399" },
    }),
    [],
  );

  const togglePlatform = (id: string) => {
    setSelected((cur) => {
      const base = cur ?? platforms.filter((p) => p.status === "active").map((p) => p.id);
      return base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    });
  };

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-base font-semibold tracking-tight">Analytics</h1>
          <p className="text-xs text-muted-foreground">
            Performance across your six platform slots, built from your actual logged sessions —
            nothing here is estimated or invented.
          </p>
        </div>
        <FxWidget />
      </header>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel p-3">
        <div className="flex items-center gap-1 rounded-md bg-console p-1">
          {RANGE_PRESETS.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => setPreset(r.key)}
              className={
                preset === r.key
                  ? "rounded bg-secondary px-2.5 py-1 text-[11px] font-medium text-foreground"
                  : "rounded px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              }
            >
              {r.label}
            </button>
          ))}
        </div>

        {preset === "custom" && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={customStart}
              max={customEnd}
              onChange={(e) => setCustomStart(e.target.value)}
              className="numeric rounded-md border border-input bg-console px-2 py-1 text-xs outline-none focus:border-ring"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <input
              type="date"
              value={customEnd}
              min={customStart}
              max={today}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="numeric rounded-md border border-input bg-console px-2 py-1 text-xs outline-none focus:border-ring"
            />
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <span className="label-micro">Metric</span>
          <select
            value={metric}
            onChange={(e) => setMetric(e.target.value as MetricKey)}
            className="rounded-md border border-input bg-console px-2 py-1 text-xs outline-none focus:border-ring"
          >
            {METRIC_KEYS.map((m) => (
              <option key={m} value={m}>
                {METRIC_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label-micro mr-1">Platforms</span>
        {platforms.map((p, i) => {
          const active = selectedIds.includes(p.id);
          const idx = selectedIds.indexOf(p.id);
          const color = LINE_COLORS[(idx >= 0 ? idx : i) % LINE_COLORS.length];
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => togglePlatform(p.id)}
              className={
                active
                  ? "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                  : "flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground opacity-60"
              }
              style={active ? { borderColor: color, color } : undefined}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: active ? color : "currentColor" }}
              />
              {p.displayName?.trim() || p.name}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <SummaryCard label="Total USD" value={fmtUsd(combined.totalUsd)} />
        <SummaryCard label="Hours streamed" value={fmtHours(combined.totalHours * 60)} />
        <SummaryCard
          label="Avg USD / hr"
          value={combined.avgUsdPerHour !== null ? fmtUsd(combined.avgUsdPerHour) : "—"}
        />
      </div>

      <FollowerMovement
        stats={statsByPlatform.filter((x) => selectedIds.includes(x.platformId))}
        labels={labelsFrom(platforms)}
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <InsightCard
          icon={<TrendingUp className="size-3.5" />}
          label="Best performing"
          value={platformName(bestId)}
          detail={highlights.best ? `${fmtUsd(highlights.best.usd)} earned this period` : undefined}
        />
        <InsightCard
          icon={<ArrowUp className="size-3.5 text-emerald-400" />}
          label="Strongest improvement"
          value={platformName(improvingId)}
          detail={changeDetail(highlights.improvement)}
        />
        <InsightCard
          icon={<ArrowDown className="size-3.5 text-destructive" />}
          label="Biggest decline"
          value={platformName(decliningId)}
          detail={changeDetail(highlights.decline)}
        />
      </div>
      <p className="-mt-1 text-[10px] text-muted-foreground">
        Compared with the previous {periodDays} days ({prevRange.start} → {prevRange.end}) · ranked by dollars earned ·
        changes under $1 and balance adjustments are ignored
      </p>

      <div className="rounded-lg border border-border bg-panel p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="label-micro">{METRIC_LABELS[metric]} over time</p>
          <p className="text-[10px] text-muted-foreground">
            Bucketed by {granularity} · {start} → {end}
          </p>
        </div>
        {chartData.length === 0 || selectedIds.length === 0 ? (
          <p className="py-16 text-center text-xs text-muted-foreground">
            No sessions logged for this range/platform selection yet.
          </p>
        ) : (
          <ChartContainer config={chartConfig} className="aspect-auto h-[340px] w-full">
            <LineChart
              // A new range or grouping starts the chart afresh, so no hover state from the old data can linger.
              key={`${start}|${end}|${granularity}`}
              data={chartData}
              margin={{ left: 4, right: 12, top: 8, bottom: 0 }}
              style={{ cursor: "pointer" }}
              onClick={(state) => {
                const i = pointIndexFromClick(state, chartData.map((d) => d.label));
                const bucket = i === null ? undefined : seriesPoints[i]?.bucket;
                if (bucket) setSelectedBucket(bucket);
              }}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={11}
              />
              <YAxis tickLine={false} axisLine={false} width={48} fontSize={11} />
              {selPoint && <ReferenceLine x={selPoint.label} stroke="#94a3b8" strokeDasharray="3 3" />}
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={popupLabel(metric, granularity)}
                  />
                }
              />
              {selectedIds.map((id) => (
                <Line
                  key={id}
                  type="monotone"
                  dataKey={id}
                  stroke={`var(--color-${id})`}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
        )}
      </div>

      {selPoint ? (
        <DayDetail
          heading={bucketHeading(selPoint.bucket, granularity)}
          entries={entriesInBucket(rows, selectedIds, selPoint.bucket, granularity)}
          platforms={platforms}
          selectedIds={selectedIds}
          usdPrimaryIds={usdPrimaryIds}
          granularity={granularity}
          hasPrev={selIndex > 0}
          hasNext={selIndex < seriesPoints.length - 1}
          onPrev={() => setSelectedBucket(seriesPoints[selIndex - 1]?.bucket ?? null)}
          onNext={() => setSelectedBucket(seriesPoints[selIndex + 1]?.bucket ?? null)}
          onClose={() => setSelectedBucket(null)}
        />
      ) : (
        chartData.length > 0 && (
          <p className="-mt-2 px-1 text-[10px] text-muted-foreground">
            Tap or click a date on the graph to list its sessions.
          </p>
        )
      )}

      <div className="rounded-lg border border-border bg-panel p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="label-micro">
            Growth trend — {TREND_WINDOW}-day average {METRIC_LABELS[metric].toLowerCase()}
          </p>
          <p className="text-[10px] text-muted-foreground">
            Bucketed by {granularity} · {start} → {end}
          </p>
        </div>
        {!isCumulativeMetric ? (
          <p className="py-16 text-center text-xs text-muted-foreground">
            A per-hour rate can't be combined across multiple platforms by simple addition —
            switch the metric above to USD, Tokens or Hours to see the growth trend
            across your whole lineup.
          </p>
        ) : cumulativeData.length === 0 || selectedIds.length === 0 ? (
          <p className="py-16 text-center text-xs text-muted-foreground">
            No sessions logged for this range/platform selection yet.
          </p>
        ) : (
          <ChartContainer config={cumulativeChartConfig} className="aspect-auto h-[220px] w-full">
            <LineChart data={cumulativeData} margin={{ left: 4, right: 12, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={11}
              />
              <YAxis tickLine={false} axisLine={false} width={48} fontSize={11} />
              <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
              <Line
                type="monotone"
                dataKey="average"
                stroke="var(--color-average)"
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ChartContainer>
        )}
      </div>

      <WeeklyEarnings rows={rows} selectedIds={selectedIds} />

      <PlatformEarnings
        rows={rows}
        selectedIds={selectedIds}
        start={start}
        end={end}
        platformLabels={labelsFrom(platforms)}
        colorFor={(id) => chartConfig[id]?.color ?? "#94a3b8"}
      />

      <ForexSection />

      <WeekdayEarnings
        rows={rows}
        selectedIds={selectedIds}
        start={start}
        end={end}
        platformLabels={labelsFrom(platforms)}
      />

      <PerformanceAnalytics
        rows={rows}
        selectedIds={selectedIds}
        start={start}
        end={end}
        platformLabels={labelsFrom(platforms)}
      />

      <div className="overflow-x-auto rounded-lg border border-border bg-panel">
        <table className="w-full min-w-[860px] text-xs">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="px-3 py-2 font-medium">Platform</th>
              <th className="px-3 py-2 font-medium">Sessions</th>
              <th className="px-3 py-2 font-medium">USD</th>
              <th className="px-3 py-2 font-medium">Tokens</th>
              <th className="px-3 py-2 font-medium">Hours</th>
              <th className="px-3 py-2 font-medium">USD / hr</th>
              <th className="px-3 py-2 font-medium">Followers</th>
            </tr>
          </thead>
          <tbody>
            {platforms.filter((p) => selectedIds.includes(p.id)).map((p) => {
              const stats = statsByPlatform.find((s) => s.platformId === p.id);
              const move = movementByPlatform.find((m) => m.platformId === p.id);
              if (!stats || !move) return null;
              // No entries in this range is not the same as earning nothing.
              if (stats.sessionCount === 0) {
                return (
                  <tr key={p.id} className="border-b border-border/60 last:border-0">
                    <td className="px-3 py-2 font-medium">
                      {p.displayName?.trim() || p.name}
                      {p.status === "inactive" && (
                        <span className="ml-1.5 text-[9px] uppercase text-muted-foreground">inactive</span>
                      )}
                    </td>
                    <td colSpan={6} className="px-3 py-2 text-muted-foreground">
                      No data in this range
                    </td>
                  </tr>
                );
              }
              return (
                <tr key={p.id} className="border-b border-border/60 last:border-0">
                  <td className="px-3 py-2 font-medium">{p.displayName?.trim() || p.name}</td>
                  <td className="numeric px-3 py-2">{stats.sessionCount}</td>
                  <td className="px-3 py-2">
                    <div className="numeric">{fmtUsd(stats.totalUsd)}</div>
                    <TrendBadge movement={move.usd} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="numeric">
                      {stats.totalTokens !== null ? fmtNum(stats.totalTokens) : "—"}
                    </div>
                    <TrendBadge movement={move.tokens} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="numeric">{fmtHours(stats.totalHours * 60)}</div>
                    <TrendBadge movement={move.hours} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="numeric">
                      {stats.avgUsdPerHour !== null ? fmtUsd(stats.avgUsdPerHour) : "—"}
                    </div>
                    <TrendBadge movement={move.usdPerHour} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="numeric">
                      {stats.followerChange !== null
                        ? `${stats.followerChange > 0 ? "+" : ""}${fmtNum(stats.followerChange)}`
                        : "—"}
                    </div>
                    <TrendBadge movement={move.followers} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="border-t border-border px-3 py-2 text-[10px] text-muted-foreground">
          Trend chips compare this range to the immediately preceding period of equal length.
          BongaCams always uses its actual recorded USD, never a token conversion.
        </p>
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-3 py-2.5">
      <p className="label-micro">{label}</p>
      <p className="numeric mt-0.5 text-lg font-semibold leading-none">{value}</p>
    </div>
  );
}

const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${fmtUsd(Math.abs(n))}`;

/** "+$62.40 (+18%) vs previous period" — the same dollars and percentages the platform table shows. */
const changeDetail = (h: PlatformHighlight | null): string | undefined => {
  if (!h || h.changeUsd === undefined) return undefined;
  const pct =
    h.pctChange === null || h.pctChange === undefined
      ? "new — nothing in the previous period"
      : `${h.pctChange > 0 ? "+" : h.pctChange < 0 ? "−" : ""}${Math.abs(h.pctChange)}%`;
  return `${signedUsd(h.changeUsd)} (${pct}) vs previous period`;
};

function InsightCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string | undefined;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-panel px-3 py-2.5">
      <div className="grid size-8 shrink-0 place-items-center rounded-md bg-console">{icon}</div>
      <div>
        <p className="label-micro">{label}</p>
        <p className="text-sm font-semibold">{value === "—" ? "Not enough data yet" : value}</p>
        {detail && value !== "—" && <p className="numeric text-[11px] text-muted-foreground">{detail}</p>}
      </div>
    </div>
  );
}
