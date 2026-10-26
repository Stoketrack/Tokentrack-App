import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtUsd } from "@/lib/tokentrack/store";
import {
  BAND_NAMES,
  DEFAULT_BAND_STARTS,
  WEEKDAY_NAMES,
  buildSessions,
  detectExceptional,
  groupSessions,
  median,
  rankByTypical,
  validBandStarts,
  type BandName,
  type GroupStat,
  type Reliability,
} from "@/lib/tokentrack/analytics";
import type { EntryRow } from "@/lib/tokentrack/types";

type PlatformLabels = Record<string, { short: string; full: string }>;
type Tab = "actual" | "typical" | "exceptional";

const BAND_KEY = "tokentrack.timeBands.v1";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
const money = (n: number | null) => (n === null ? "—" : fmtUsd(n));

const RELIABILITY_STYLE: Record<Reliability, string> = {
  none: "text-muted-foreground",
  "very low": "text-amber-400",
  low: "text-amber-400",
  fair: "text-muted-foreground",
  reasonable: "text-emerald-400",
};

/** Where the user's chosen time-of-day boundaries live. A display preference only — never sent to the database. */
function useBandStarts() {
  const [starts, setStarts] = useState<number[]>([...DEFAULT_BAND_STARTS]);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BAND_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed) && validBandStarts(parsed as number[])) setStarts(parsed as number[]);
      }
    } catch {
      /* no saved preference */
    }
  }, []);
  const save = (next: number[]) => {
    setStarts(next);
    try {
      window.localStorage.setItem(BAND_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  };
  return [starts, save] as const;
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded border px-2 py-1 text-[10px] font-semibold uppercase tracking-wider transition-colors",
        active
          ? "border-ring bg-secondary text-foreground"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th className={cn("px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground first:text-left", className)}>
      {children}
    </th>
  );
}

function RowLabel({ g, weekday }: { g: GroupStat; weekday: boolean }) {
  return (
    <td className="px-2 py-1.5 text-left">
      <span
        className={cn(
          "text-xs font-bold uppercase tracking-wider text-foreground",
          !weekday && "normal-case tracking-normal",
        )}
      >
        {g.label}
      </span>
      {g.exceptionalSessions > 0 && (
        <span className="ml-1.5 text-[9px] font-semibold uppercase text-amber-400">
          ★ {g.exceptionalSessions} exceptional
        </span>
      )}
    </td>
  );
}

function ActualTable({ stats, weekday }: { stats: GroupStat[]; weekday: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-xs">
        <thead>
          <tr className="border-b border-border">
            <Th>{weekday ? "Day" : "Time of day"}</Th>
            <Th>Sessions</Th>
            <Th>Days</Th>
            <Th>Total</Th>
            <Th>Avg / session</Th>
            <Th>$ / hour</Th>
          </tr>
        </thead>
        <tbody>
          {stats.map((g) => (
            <tr key={g.key} className="border-b border-border/50 last:border-0">
              <RowLabel g={g} weekday={weekday} />
              <td className="numeric px-2 py-1.5 text-right">{g.sessions}</td>
              <td className="numeric px-2 py-1.5 text-right">{g.days}</td>
              <td className="numeric px-2 py-1.5 text-right font-semibold">
                {g.entries === 0 ? "—" : money(g.totalUsd)}
              </td>
              <td className="numeric px-2 py-1.5 text-right">{money(g.avgPerSession)}</td>
              <td className="numeric px-2 py-1.5 text-right">{money(g.usdPerHour)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TypicalTable({ stats, weekday }: { stats: GroupStat[]; weekday: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[680px] text-xs">
        <thead>
          <tr className="border-b border-border">
            <Th>{weekday ? "Day" : "Time of day"}</Th>
            <Th>Median / session</Th>
            <Th>Typical range</Th>
            <Th>Median / day</Th>
            <Th>Actual avg / day</Th>
            <Th>Typical $ / hr</Th>
            <Th>Sample</Th>
          </tr>
        </thead>
        <tbody>
          {stats.map((g) => {
            const skewed =
              g.avgPerDay !== null && g.medianPerDay !== null && g.avgPerDay > g.medianPerDay * 1.5;
            return (
              <tr key={g.key} className="border-b border-border/50 last:border-0">
                <RowLabel g={g} weekday={weekday} />
                <td className="numeric px-2 py-1.5 text-right font-semibold">{money(g.medianPerSession)}</td>
                <td className="numeric px-2 py-1.5 text-right text-muted-foreground">
                  {g.q1PerSession === null ? "—" : `${fmtUsd(g.q1PerSession)}–${fmtUsd(g.q3PerSession ?? 0)}`}
                </td>
                <td className="numeric px-2 py-1.5 text-right font-semibold">{money(g.medianPerDay)}</td>
                <td className={cn("numeric px-2 py-1.5 text-right", skewed ? "text-amber-400" : "text-muted-foreground")}>
                  {money(g.avgPerDay)}
                </td>
                <td className="numeric px-2 py-1.5 text-right">{money(g.typicalPerHour)}</td>
                <td className={cn("px-2 py-1.5 text-right text-[10px]", RELIABILITY_STYLE[g.reliability])}>
                  {g.reliability === "none" ? "no sessions" : `${g.reliability} · ${g.sessions}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PerformanceAnalytics({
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
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("actual");
  const [weekdayFilter, setWeekdayFilter] = useState<number | null>(null);
  const [bandFilter, setBandFilter] = useState<BandName | null>(null);
  const [editingBands, setEditingBands] = useState(false);
  const [bandError, setBandError] = useState<string | null>(null);
  const [starts, saveStarts] = useBandStarts();

  // Platform and date range come from the page's own controls. Exceptional
  // sessions are detected on THIS set — before the weekday/time chips below
  // narrow it — so toggling a chip never changes which sessions are flagged.
  const base = useMemo(
    () => buildSessions(rows, selectedIds, start, end, starts),
    [rows, selectedIds, start, end, starts],
  );
  const exceptional = useMemo(() => detectExceptional(base), [base]);

  const filtered = useMemo(
    () =>
      base.filter(
        (s) =>
          (weekdayFilter === null || s.weekday === weekdayFilter) &&
          (bandFilter === null || s.band === bandFilter),
      ),
    [base, weekdayFilter, bandFilter],
  );

  const bandKey = (s: { band: BandName | null }) => (s.band ? String(BAND_NAMES.indexOf(s.band)) : null);
  const weekdayStats = useMemo(
    () => groupSessions(filtered, (s) => String(s.weekday), WEEKDAY_NAMES, exceptional.ids),
    [filtered, exceptional],
  );
  const bandStats = useMemo(
    () => groupSessions(filtered, bandKey, BAND_NAMES, exceptional.ids),
    [filtered, exceptional],
  );
  // Ranking ignores the weekday chip (it needs several weekdays to compare) but honours the time chip.
  const rankStats = useMemo(
    () =>
      groupSessions(
        base.filter((s) => bandFilter === null || s.band === bandFilter),
        (s) => String(s.weekday),
        WEEKDAY_NAMES,
        exceptional.ids,
      ),
    [base, bandFilter, exceptional],
  );
  const rank = useMemo(() => rankByTypical(rankStats), [rankStats]);

  const matrix = useMemo(
    () =>
      WEEKDAY_NAMES.map((_, wi) =>
        BAND_NAMES.map((bn) => {
          const v = base.filter((s) => s.weekday === wi && s.band === bn && s.minutes !== null).map((s) => s.usd);
          return { n: v.length, med: median(v) };
        }),
      ),
    [base],
  );

  const timed = base.filter((s) => s.minutes !== null);
  const untimed = base.length - timed.length;
  const streamingDays = new Set(base.map((s) => s.date)).size;
  const flagged = base
    .filter((s) => exceptional.ids.has(s.id))
    .sort((a, b) => b.usd - a.usd);
  const totalUsd = base.reduce((a, s) => a + s.usd, 0);
  const flaggedUsd = flagged.reduce((a, s) => a + s.usd, 0);
  const timedUsd = timed.reduce((a, s) => a + s.usd, 0);
  const typicalTimed = timed.filter((s) => !exceptional.ids.has(s.id));
  const avgAll = timed.length ? timedUsd / timed.length : null;
  const avgTypical = typicalTimed.length
    ? typicalTimed.reduce((a, s) => a + s.usd, 0) / typicalTimed.length
    : null;
  const shortHistory = rankStats.some((g) => g.days > 0 && g.days < 8);
  const labelOf = (id: string) => platformLabels[id]?.short ?? id;
  const flaggedByWeekday = rankStats.filter((g) => g.exceptionalSessions > 0);

  const updateStart = (index: number, value: string) => {
    const [h, m] = value.split(":").map(Number);
    if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return;
    const next = [...starts];
    next[index] = h * 60 + m;
    if (!validBandStarts(next)) {
      setBandError("Each time of day must start later than the one before it.");
      return;
    }
    setBandError(null);
    saveStarts(next);
  };

  return (
    <div className="rounded-lg border border-border bg-panel">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
      >
        <span>
          <span className="label-micro block">Performance analytics</span>
          <span className="text-[11px] text-muted-foreground">
            Weekday, time of day and exceptional sessions · {start} → {end}
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-border p-4">
          {base.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              No entries recorded for this range/platform selection yet.
            </p>
          ) : (
            <>
              <p className="text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{plural(timed.length, "timed session")}</span> on{" "}
                {plural(streamingDays, "streaming day")}
                {untimed > 0 && (
                  <>
                    {" "}
                    · {plural(untimed, "entry")} with no session time (counted in totals, left out of per-session and
                    per-hour figures)
                  </>
                )}
              </p>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 w-10 text-[10px] uppercase tracking-wider text-muted-foreground">Day</span>
                  <Chip active={weekdayFilter === null} onClick={() => setWeekdayFilter(null)}>
                    All
                  </Chip>
                  {WEEKDAY_NAMES.map((n, i) => (
                    <Chip key={n} active={weekdayFilter === i} onClick={() => setWeekdayFilter(weekdayFilter === i ? null : i)}>
                      {n.slice(0, 3)}
                    </Chip>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 w-10 text-[10px] uppercase tracking-wider text-muted-foreground">Time</span>
                  <Chip active={bandFilter === null} onClick={() => setBandFilter(null)}>
                    All
                  </Chip>
                  {BAND_NAMES.map((b) => (
                    <Chip key={b} active={bandFilter === b} onClick={() => setBandFilter(bandFilter === b ? null : b)}>
                      {b}
                    </Chip>
                  ))}
                  <button
                    type="button"
                    onClick={() => setEditingBands((e) => !e)}
                    className="ml-1 text-[10px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                  >
                    {editingBands ? "Hide time bands" : "Edit time bands"}
                  </button>
                </div>

                {editingBands && (
                  <div className="rounded-md border border-border bg-console/40 p-2.5 text-[11px]">
                    <p className="mb-1.5 text-muted-foreground">
                      A session belongs to the time of day it <em>started</em> in. Set when each one begins; Evening/night
                      runs on past midnight until Morning starts again. Saved on this device only.
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {BAND_NAMES.map((b, i) => (
                        <label key={b} className="block">
                          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{b} starts</span>
                          <input
                            type="time"
                            value={hhmm(starts[i] ?? 0)}
                            onChange={(e) => updateStart(i, e.target.value)}
                            className="numeric mt-0.5 h-8 w-full rounded border border-input bg-console px-2 text-xs outline-none focus:border-ring"
                          />
                        </label>
                      ))}
                    </div>
                    {bandError && <p className="mt-1.5 text-amber-400">{bandError}</p>}
                    <button
                      type="button"
                      onClick={() => {
                        setBandError(null);
                        saveStarts([...DEFAULT_BAND_STARTS]);
                      }}
                      className="mt-1.5 text-[10px] text-muted-foreground underline decoration-dotted hover:text-foreground"
                    >
                      Reset to default times
                    </button>
                  </div>
                )}
              </div>

              <div className="flex gap-1 border-b border-border">
                {(
                  [
                    ["actual", "Actual earnings"],
                    ["typical", "Typical performance"],
                    ["exceptional", `Exceptional sessions${flagged.length ? ` (${flagged.length})` : ""}`],
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={cn(
                      "-mb-px border-b-2 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider transition-colors",
                      tab === key
                        ? "border-ring text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === "actual" && (
                <div className="space-y-4">
                  <p className="text-[11px] text-muted-foreground">
                    Every genuine entry counts here, tips and catch-up amounts included — these are the real totals.
                  </p>
                  <ActualTable stats={weekdayStats} weekday />
                  <ActualTable stats={bandStats} weekday={false} />
                </div>
              )}

              {tab === "typical" && (
                <div className="space-y-4">
                  {rank ? (
                    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                      <p>
                        <span className="font-semibold uppercase tracking-wider">Best typical day: {rank.best.label}</span> —{" "}
                        <span className="numeric font-semibold">{fmtUsd(rank.best.medianPerDay ?? 0)}</span> on a typical
                        streaming day ({plural(rank.best.days, "day")})
                      </p>
                      <p className="mt-0.5 text-emerald-400/80">
                        Weakest typical day: <span className="font-semibold uppercase">{rank.worst.label}</span> —{" "}
                        <span className="numeric">{fmtUsd(rank.worst.medianPerDay ?? 0)}</span> ({plural(rank.worst.days, "day")})
                      </p>
                      {rank.best.exceptionalSessions > 0 && (
                        <p className="mt-1 text-amber-400">
                          {rank.best.label} includes {plural(rank.best.exceptionalSessions, "exceptional session")}. The typical
                          figure is a median, so it isn't pulled up by them.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="rounded-md border border-border bg-console/40 px-3 py-2 text-xs text-muted-foreground">
                      Not enough history to rank days yet — each day needs at least 3 streaming days, and at least 2 days need
                      to qualify. The figures below show what's recorded so far.
                    </p>
                  )}
                  {shortHistory && (
                    <p className="text-[11px] text-amber-400">
                      Short history: some days have fewer than 8 streaming days behind them. Treat rankings as an early
                      indication, not a settled conclusion.
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    "Typical" uses the median, so one unusually large session can't distort it. "Actual avg / day" is the plain
                    average including everything — it turns amber when it sits well above the typical figure.
                  </p>
                  <TypicalTable stats={weekdayStats} weekday />
                  <TypicalTable stats={bandStats} weekday={false} />

                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Day × time of day — median per session (number of sessions)
                    </p>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[520px] text-xs">
                        <thead>
                          <tr className="border-b border-border">
                            <Th>Day</Th>
                            {BAND_NAMES.map((b) => (
                              <Th key={b}>{b}</Th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {WEEKDAY_NAMES.map((name, wi) => (
                            <tr key={name} className="border-b border-border/50 last:border-0">
                              <td className="px-2 py-1.5 text-xs font-bold uppercase tracking-wider">{name}</td>
                              {BAND_NAMES.map((b, bi) => {
                                const cell = matrix[wi]?.[bi];
                                return (
                                  <td
                                    key={b}
                                    className={cn(
                                      "numeric px-2 py-1.5 text-right",
                                      cell && cell.n > 0 && cell.n < 3 && "text-muted-foreground",
                                    )}
                                  >
                                    {cell && cell.n > 0 ? (
                                      <>
                                        {money(cell.med)} <span className="text-[10px] text-muted-foreground">({cell.n})</span>
                                      </>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Dimmed cells rest on fewer than 3 sessions. Empty cells mean no session started in that time slot.
                    </p>
                  </div>
                </div>
              )}

              {tab === "exceptional" && (
                <div className="space-y-3">
                  <div className="rounded-md border border-border bg-console/40 p-2.5 text-[11px] text-muted-foreground">
                    <p>{exceptional.rule}</p>
                    {exceptional.reliable && exceptional.median !== null && exceptional.threshold !== null && (
                      <p className="mt-1">
                        Typical session: <span className="numeric font-semibold text-foreground">{fmtUsd(exceptional.median)}</span>{" "}
                        · flagged above{" "}
                        <span className="numeric font-semibold text-foreground">{fmtUsd(exceptional.threshold)}</span> · baseline of{" "}
                        {plural(exceptional.sessionCount, "timed session")}
                      </p>
                    )}
                  </div>

                  {flagged.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      {exceptional.reliable
                        ? "No sessions stand out from the usual pattern in this selection."
                        : "Nothing is flagged yet — see the note above."}
                    </p>
                  ) : (
                    <>
                      <p className="text-[11px] text-muted-foreground">
                        These {plural(flagged.length, "session")} earned{" "}
                        <span className="numeric font-semibold text-foreground">{fmtUsd(flaggedUsd)}</span>
                        {totalUsd > 0 && ` — ${Math.round((flaggedUsd / totalUsd) * 100)}% of everything recorded in this selection`}.
                        {avgAll !== null && avgTypical !== null && (
                          <>
                            {" "}
                            Average per session is <span className="numeric font-semibold text-foreground">{fmtUsd(avgAll)}</span>{" "}
                            with them and <span className="numeric font-semibold text-foreground">{fmtUsd(avgTypical)}</span> without.
                          </>
                        )}{" "}
                        They stay in every actual total — they are only set apart here so you can judge them.
                      </p>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[560px] text-xs">
                          <thead>
                            <tr className="border-b border-border">
                              <Th>Date</Th>
                              <Th>Platform</Th>
                              <Th>Time of day</Th>
                              <Th>Earned</Th>
                              <Th>× typical</Th>
                              <Th>Note</Th>
                            </tr>
                          </thead>
                          <tbody>
                            {flagged.map((s) => (
                              <tr key={s.id} className="border-b border-border/50 last:border-0">
                                <td className="px-2 py-1.5 text-left">
                                  <span className="text-xs font-bold uppercase tracking-wider">{WEEKDAY_NAMES[s.weekday]}</span>{" "}
                                  <span className="text-muted-foreground">{shortDate(s.date)}</span>
                                </td>
                                <td className="px-2 py-1.5 text-right font-semibold">{labelOf(s.platformId)}</td>
                                <td className="px-2 py-1.5 text-right text-muted-foreground">{s.band ?? "—"}</td>
                                <td className="numeric px-2 py-1.5 text-right font-semibold text-amber-400">{fmtUsd(s.usd)}</td>
                                <td className="numeric px-2 py-1.5 text-right">
                                  {exceptional.median ? `${(s.usd / exceptional.median).toFixed(1)}×` : "—"}
                                </td>
                                <td className="max-w-[10rem] truncate px-2 py-1.5 text-right text-muted-foreground">{s.note || "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div>
                        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          One-off or a pattern?
                        </p>
                        <ul className="space-y-0.5 text-[11px]">
                          {flaggedByWeekday.map((g) => (
                            <li key={g.key} className="flex justify-between gap-2">
                              <span className="font-bold uppercase tracking-wider">{g.label}</span>
                              <span className={g.exceptionalDates > 1 ? "text-emerald-400" : "text-muted-foreground"}>
                                {g.exceptionalDates > 1
                                  ? `repeats — exceptional sessions on ${g.exceptionalDates} different dates`
                                  : "one-off — a single date"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Entries that record a balance catch-up rather than a live session (for example an opening-balance
                        entry) can show up here too — check the Note column to tell them apart from genuine tips.
                      </p>
                    </>
                  )}
                </div>
              )}

              <p className="border-t border-border pt-2 text-[10px] text-muted-foreground">
                A day is the entry's own date; a session that crosses midnight stays on the date it started and is placed in the
                time of day it started in. Hours and per-session figures use only entries with a recorded session time.
                Everything here is a view of your existing records — nothing is changed, hidden or removed.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
