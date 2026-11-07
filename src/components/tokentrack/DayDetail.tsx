import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  deriveRow,
  durationMinutes,
  fmtNum,
  fmtUsd,
  normalizeHHmm,
} from "@/lib/tokentrack/store";
import type { EntryRow } from "@/lib/tokentrack/types";

interface PlatformInfo {
  id: string;
  name: string;
  displayName?: string | null | undefined;
  status: string;
}

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
};

const clock = (stored?: string | null) => {
  const n = normalizeHHmm(stored ?? "");
  return n ? `${n.slice(0, 2)}:${n.slice(2)}` : null;
};

const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });

function Th({ children, align = "right" }: { children?: React.ReactNode; align?: "left" | "right" }) {
  return (
    <th
      className={cn(
        "px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground",
        align === "left" ? "text-left" : "text-right",
      )}
    >
      {children}
    </th>
  );
}

/**
 * The entries behind one point on the earnings graph, so a date can be checked
 * without any manual adding up. It lists every entry (timed or not) for the
 * graph's selected platforms, so its total always equals the graph's. Platforms
 * with no entries are shown as "no entries" — never as $0 — because having no
 * record is not the same as earning nothing.
 */
export function DayDetail({
  heading,
  entries,
  platforms,
  selectedIds,
  usdPrimaryIds,
  granularity,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
}: {
  heading: { weekday: string | null; title: string };
  entries: EntryRow[];
  platforms: PlatformInfo[];
  selectedIds: string[];
  usdPrimaryIds: ReadonlySet<string>;
  granularity: string;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const label = (id: string) => {
    const p = platforms.find((x) => x.id === id);
    return { short: p?.displayName?.trim() || p?.name || id, full: p?.name ?? id };
  };
  const rows = entries.map((e) => {
    const timed = durationMinutes(e.startTime, e.endTime);
    const minutes = timed !== null && timed > 0 ? timed : e.minutes && e.minutes > 0 ? e.minutes : null;
    const start = clock(e.startTime);
    const end = clock(e.endTime);
    return {
      e,
      usd: deriveRow(e).usdValue,
      minutes,
      time: start && end ? `${start}–${end}` : null,
      overnight: start && end ? end < start : false,
    };
  });
  const total = Math.round(rows.reduce((s, r) => s + r.usd, 0) * 100) / 100;
  const sessions = rows.filter((r) => r.minutes !== null);
  const totalMinutes = sessions.reduce((s, r) => s + (r.minutes ?? 0), 0);
  const multiDay = granularity !== "day";

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="label-micro">Sessions on this date</p>
          <p className="mt-0.5">
            {heading.weekday && (
              <span className="mr-2 text-sm font-bold uppercase tracking-wider text-foreground">
                {heading.weekday}
              </span>
            )}
            <span className="text-sm text-muted-foreground">{heading.title}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onPrev}
            disabled={!hasPrev}
            aria-label="Previous date"
            className="grid size-7 place-items-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={!hasNext}
            aria-label="Next date"
            className="grid size-7 place-items-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronRight className="size-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close session list"
            className="grid size-7 place-items-center rounded border border-border text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-border pb-2">
        <span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Total earned
          </span>{" "}
          <span className="numeric text-base font-bold text-foreground">{fmtUsd(total)}</span>
        </span>
        <span className="text-[11px] text-muted-foreground">
          {rows.length} {rows.length === 1 ? "entry" : "entries"}
          {sessions.length > 0 && ` · ${sessions.length} timed, ${duration(totalMinutes)} streamed`}
          {rows.length - sessions.length > 0 && ` · ${rows.length - sessions.length} with no session time`}
        </span>
      </div>

      <div className="mt-2">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          By platform
        </p>
        <ul className="grid gap-1 sm:grid-cols-2">
          {platforms.map((p) => {
            const mine = rows.filter((r) => r.e.platformId === p.id);
            const selected = selectedIds.includes(p.id);
            const l = label(p.id);
            const sum = Math.round(mine.reduce((s, r) => s + r.usd, 0) * 100) / 100;
            return (
              <li
                key={p.id}
                className={cn(
                  "flex items-baseline justify-between gap-2 rounded border border-border/60 px-2 py-1 text-[11px]",
                  mine.length === 0 && "opacity-60",
                )}
              >
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-foreground">{l.short}</span>{" "}
                  <span className="text-muted-foreground">{l.full}</span>
                  {p.status === "inactive" && (
                    <span className="ml-1 text-[9px] uppercase text-muted-foreground">inactive</span>
                  )}
                </span>
                {mine.length > 0 ? (
                  <span className="numeric shrink-0 font-semibold text-foreground">
                    {fmtUsd(sum)}
                    <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                      ({mine.length})
                    </span>
                  </span>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {selected ? "no entries" : "not selected"}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No entries recorded for the selected platforms on this date.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs">
            <thead>
              <tr className="border-b border-border">
                {multiDay && <Th align="left">Date</Th>}
                <Th align="left">Time</Th>
                <Th align="left">Platform</Th>
                <Th>Duration</Th>
                <Th>Tokens</Th>
                <Th>Earned</Th>
                <Th align="left">Note</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const l = label(r.e.platformId);
                const approx = usdPrimaryIds.has(r.e.platformId);
                return (
                  <tr key={r.e.id} className="border-b border-border/50 last:border-0">
                    {multiDay && (
                      <td className="px-2 py-1.5 text-left text-muted-foreground">{shortDate(r.e.date)}</td>
                    )}
                    <td className="numeric px-2 py-1.5 text-left">
                      {r.time ?? <span className="text-muted-foreground">no session time</span>}
                      {r.overnight && (
                        <span className="ml-1 text-[9px] uppercase text-muted-foreground">overnight</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-left font-semibold">{l.short}</td>
                    <td className="numeric px-2 py-1.5 text-right">
                      {r.minutes !== null ? duration(r.minutes) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="numeric px-2 py-1.5 text-right">
                      {r.e.tokens !== null && r.e.tokens !== undefined ? (
                        <>
                          {approx && <span className="text-muted-foreground">≈ </span>}
                          {fmtNum(r.e.tokens)}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="numeric px-2 py-1.5 text-right font-semibold">{fmtUsd(r.usd)}</td>
                    <td className="max-w-[12rem] truncate px-2 py-1.5 text-left text-muted-foreground" title={r.e.note}>
                      {r.e.note || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[10px] text-muted-foreground">
        "≈" marks token figures estimated from the USD amount for platforms entered by earnings. A dash means nothing was
        recorded, not zero.
      </p>
    </div>
  );
}
