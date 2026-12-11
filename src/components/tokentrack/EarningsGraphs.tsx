import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtUsd } from "@/lib/tokentrack/store";
import {
  WEEKDAY_NAMES,
  compareWeeks,
  computePlatformShares,
  computeWeeklyEarnings,
  suspectedCatchUps,
  todayPH,
  type WeekBucket,
} from "@/lib/tokentrack/analytics";
import type { EntryRow } from "@/lib/tokentrack/types";

type PlatformLabels = Record<string, { short: string; full: string }>;

const VISIBLE_WEEKS = 16;
const STEP_WEEKS = 4;

// Dates are shown in UTC on purpose: they are plain calendar dates (Philippine
// dates, as entered), so the viewer's own timezone must never shift them.
const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const weekRange = (w: WeekBucket) => `${fmtDay(w.start)} – ${fmtDay(w.end)}`;
const compact = (usd: number) => `$${Math.round(usd).toLocaleString("en-US")}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${fmtUsd(Math.abs(n))}`;

/**
 * Weekly Earnings — Actual USD.
 *
 * One column per ISO calendar week (Monday–Sunday, Philippine dates). These are
 * real totals, not averages: only recorded session earnings count — never
 * payouts, opening balances or entries marked as balance adjustments — and the
 * platform buttons above the graphs choose which platforms are included.
 */
export function WeeklyEarnings({ rows, selectedIds }: { rows: EntryRow[]; selectedIds: string[] }) {
  const today = todayPH();
  const [back, setBack] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  const weeks = useMemo(() => computeWeeklyEarnings(rows, selectedIds, today), [rows, selectedIds, today]);
  const suspects = useMemo(() => suspectedCatchUps(rows, selectedIds), [rows, selectedIds]);

  const maxBack = Math.max(0, weeks.length - VISIBLE_WEEKS);
  const offset = Math.min(back, maxBack);
  const end = weeks.length - offset;
  const visible = weeks.slice(Math.max(0, end - VISIBLE_WEEKS), end);
  const peak = Math.max(1, ...visible.map((w) => w.usd));

  // Default to the latest FINISHED week, so the comparison is like for like.
  const selected =
    weeks.find((w) => w.start === picked) ?? [...weeks].reverse().find((w) => !w.inProgress) ?? weeks[weeks.length - 1];
  const previous = selected ? weeks[weeks.indexOf(selected) - 1] : undefined;
  const change = selected ? compareWeeks(selected, previous) : null;

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="label-micro">Weekly Earnings — Actual USD</p>
          <p className="text-[10px] text-muted-foreground">
            Monday–Sunday, Philippine time · real totals, not averages · excludes payouts, opening balances and balance
            adjustments
          </p>
        </div>
        {weeks.length > VISIBLE_WEEKS && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Show earlier weeks"
              disabled={offset >= maxBack}
              onClick={() => setBack(Math.min(maxBack, offset + STEP_WEEKS))}
              className="grid size-7 place-items-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Show later weeks"
              disabled={offset === 0}
              onClick={() => setBack(Math.max(0, offset - STEP_WEEKS))}
              className="grid size-7 place-items-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
      </div>

      {suspects.count > 0 && (
        <p className="mb-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-400">
          {suspects.count} {suspects.count === 1 ? "entry" : "entries"} worth {fmtUsd(suspects.usd)} (
          {suspects.dates.map(fmtDay).join(", ")}) look like opening-balance or catch-up amounts but aren't marked as
          balance adjustments yet, so they are counted as earnings here. They'll drop out once marked.
        </p>
      )}

      {weeks.length === 0 || !selected ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          No recorded earnings for the selected platforms yet.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto pb-1">
            <div className="flex min-w-[34rem] items-end gap-1">
              {visible.map((w, i) => {
                const isSel = w.start === selected.start;
                const prev = visible[i - 1];
                const showYear = i === 0 || (prev && prev.isoYear !== w.isoYear);
                return (
                  <button
                    key={w.start}
                    type="button"
                    onClick={() => setPicked(w.start)}
                    aria-pressed={isSel}
                    aria-label={`Week ${w.isoWeek} ${w.isoYear}, ${weekRange(w)}: ${fmtUsd(w.usd)}${w.inProgress ? ", in progress" : ""}`}
                    className={cn(
                      "flex min-w-0 flex-1 flex-col items-center gap-1 rounded px-0.5 pb-1 pt-1 transition-colors hover:bg-secondary/40",
                      isSel && "bg-secondary/60",
                    )}
                  >
                    <span className={cn("numeric text-[10px] font-semibold", w.usd === 0 && "text-muted-foreground")}>
                      {compact(w.usd)}
                    </span>
                    <span className="flex h-32 w-full items-end justify-center">
                      <span
                        className={cn(
                          "w-4/5 rounded-t-sm",
                          w.inProgress
                            ? "border border-dashed border-emerald-400 bg-emerald-400/25"
                            : isSel
                              ? "bg-emerald-400"
                              : "bg-muted-foreground/50",
                        )}
                        style={{ height: w.usd > 0 ? `${Math.max((w.usd / peak) * 100, 2)}%` : "2px" }}
                      />
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wide">W{w.isoWeek}</span>
                    <span className="h-3 text-[9px] leading-3 text-muted-foreground">
                      {w.inProgress ? "in progress" : showYear ? w.isoYear : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 rounded-md border border-border bg-console/40 p-3">
            <p className="text-xs">
              <span className="font-bold uppercase tracking-wider">
                Week {selected.isoWeek} · {selected.isoYear}
              </span>{" "}
              <span className="text-muted-foreground">{weekRange(selected)}</span>
              {selected.inProgress && (
                <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-400">
                  In progress
                </span>
              )}
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <p className="text-muted-foreground">This week</p>
                <p className="numeric text-base font-semibold">{fmtUsd(selected.usd)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">{previous ? `Week ${previous.isoWeek}` : "Previous week"}</p>
                <p className="numeric text-base font-semibold">{previous ? fmtUsd(previous.usd) : "—"}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Change</p>
                {change ? (
                  <p
                    className={cn(
                      "numeric text-base font-semibold",
                      change.diffUsd > 0 ? "text-emerald-400" : change.diffUsd < 0 ? "text-token" : "text-foreground",
                    )}
                  >
                    {signed(change.diffUsd)}
                    <span className="block text-[11px]">
                      {change.pct === null
                        ? "n/a — last week was $0"
                        : `${change.pct > 0 ? "+" : change.pct < 0 ? "−" : ""}${Math.abs(change.pct)}%`}
                    </span>
                  </p>
                ) : (
                  <p className="text-base font-semibold text-muted-foreground">—</p>
                )}
              </div>
            </div>
            {selected.inProgress && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                This week isn't finished yet, so it is being compared with a complete week — expect the change to look low
                until Sunday ends.
              </p>
            )}
            {!previous && (
              <p className="mt-2 text-[11px] text-muted-foreground">No earlier week is recorded to compare with.</p>
            )}

            <div className="mt-3 grid grid-cols-7 gap-1">
              {selected.days.map((d) => (
                <div key={d.date} className="rounded border border-border/60 px-1 py-1.5 text-center">
                  <p className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {WEEKDAY_NAMES[d.weekday]?.slice(0, 3)}
                  </p>
                  <p className="text-[9px] text-muted-foreground">{new Date(`${d.date}T00:00:00Z`).getUTCDate()}</p>
                  <p className={cn("numeric text-[10px] font-semibold sm:text-xs", d.usd === 0 && "text-muted-foreground")}>
                    {d.usd === 0 ? "—" : fmtUsd(d.usd)}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              The seven days add up to {fmtUsd(selected.usd)} across {selected.streamingDays}{" "}
              {selected.streamingDays === 1 ? "streaming day" : "streaming days"}.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

const RADIUS = 56;
const CIRC = 2 * Math.PI * RADIUS;

/**
 * Earnings by Platform — USD.
 *
 * Where actual earnings came from in the date range chosen above. Only
 * platforms that earned something make up the whole, so one with nothing in
 * the period can't distort the picture; it's listed underneath instead.
 */
export function PlatformEarnings({
  rows,
  selectedIds,
  start,
  end,
  platformLabels,
  colorFor,
}: {
  rows: EntryRow[];
  selectedIds: string[];
  start: string;
  end: string;
  platformLabels: PlatformLabels;
  colorFor: (id: string) => string;
}) {
  const { shares, total, noEarnings } = useMemo(
    () => computePlatformShares(rows, selectedIds, start, end),
    [rows, selectedIds, start, end],
  );
  const label = (id: string) => platformLabels[id] ?? { short: id, full: id };
  let used = 0;

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="mb-2">
        <p className="label-micro">Earnings by Platform — USD</p>
        <p className="text-[10px] text-muted-foreground">
          {start} → {end} (follows the date range above) · actual earnings only
        </p>
      </div>

      {total <= 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          No earnings recorded for the selected platforms in this period.
        </p>
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-6">
          <div className="relative size-40 shrink-0">
            <svg viewBox="0 0 160 160" className="size-40 -rotate-90" role="img" aria-label="Earnings share by platform">
              <circle cx="80" cy="80" r={RADIUS} fill="none" strokeWidth="24" className="stroke-secondary/40" />
              {shares.map((s) => {
                const frac = s.usd / total;
                const len = Math.max(0, frac * CIRC - (shares.length > 1 ? 2 : 0));
                const el = (
                  <circle
                    key={s.platformId}
                    cx="80"
                    cy="80"
                    r={RADIUS}
                    fill="none"
                    stroke={colorFor(s.platformId)}
                    strokeWidth="24"
                    strokeDasharray={`${len} ${CIRC - len}`}
                    strokeDashoffset={-used * CIRC}
                  />
                );
                used += frac;
                return el;
              })}
            </svg>
            <div className="absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="numeric text-lg font-semibold leading-tight">{fmtUsd(total)}</p>
                <p className="text-[10px] text-muted-foreground">total earned</p>
              </div>
            </div>
          </div>

          <ul className="w-full min-w-0 flex-1 space-y-1.5">
            {shares.map((s) => (
              <li key={s.platformId} className="flex items-center justify-between gap-3 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorFor(s.platformId) }} />
                  <span className="truncate">
                    <span className="font-semibold">{label(s.platformId).short}</span>{" "}
                    <span className="text-muted-foreground">{label(s.platformId).full}</span>
                  </span>
                </span>
                <span className="numeric shrink-0">
                  <span className="font-semibold">{fmtUsd(s.usd)}</span>{" "}
                  <span className="text-muted-foreground">· {s.pct}%</span>
                </span>
              </li>
            ))}
            {noEarnings.length > 0 && (
              <li className="pt-1 text-[10px] text-muted-foreground">
                No earnings in this period: {noEarnings.map((id) => label(id).short).join(", ")}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
