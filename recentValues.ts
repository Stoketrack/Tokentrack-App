import { useCallback, useEffect, useState } from "react";

const MAX_RECENTS = 5;
const STORAGE_PREFIX = "tokentrack.recent";

function storageKey(namespace: string, platformId: string): string {
  return `${STORAGE_PREFIX}.${namespace}.${platformId}`;
}

/** Reads the current recent-value list for one field/platform. Never throws. */
export function loadRecentValues(namespace: string, platformId: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey(namespace, platformId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Moves `value` to the front of the recent list (deduping any earlier
 * occurrence), caps at MAX_RECENTS, and never numerically sorts — the
 * order is purely "most recently used first". Blank values are ignored
 * so a cleared/abandoned field never pollutes the list.
 */
export function pushRecentValue(namespace: string, platformId: string, value: string): string[] {
  const trimmed = value.trim();
  const current = loadRecentValues(namespace, platformId);
  if (!trimmed) return current;
  const next = [trimmed, ...current.filter((v) => v !== trimmed)].slice(0, MAX_RECENTS);
  try {
    window.localStorage.setItem(storageKey(namespace, platformId), JSON.stringify(next));
  } catch {
    /* storage unavailable — recents just won't persist this session */
  }
  return next;
}

/** React binding: recent values for one field/platform, plus a setter that also persists. */
export function useRecentValues(namespace: string, platformId: string) {
  const [values, setValues] = useState<string[]>(() => loadRecentValues(namespace, platformId));

  // The dialog this is used in can stay mounted while the selected platform
  // changes, so re-read whenever platformId changes rather than only at mount.
  useEffect(() => {
    setValues(loadRecentValues(namespace, platformId));
  }, [namespace, platformId]);

  const push = useCallback(
    (value: string) => {
      setValues(pushRecentValue(namespace, platformId, value));
    },
    [namespace, platformId],
  );

  const reload = useCallback(() => {
    setValues(loadRecentValues(namespace, platformId));
  }, [namespace, platformId]);

  return { values, push, reload };
}

/** One shared history for every platform card — start and end times are habits of the person, not of a platform. */
export const ALL_PLATFORMS = "all";

const timeKey = (v: string) => v.replace(/\D/g, "");

/**
 * Merges several "most recent first" lists of times into one: duplicates removed (so "20:00" and
 * "2000" count as the same time), first list wins on order, capped at MAX_RECENTS. A time with exactly
 * four digits comes back as plain HHMM, the format the Add Row fields use.
 */
export function mergeRecentTimes(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const key = timeKey(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(key.length === 4 ? key : raw.trim());
      if (out.length === MAX_RECENTS) return out;
    }
  }
  return out;
}

/**
 * The most recent distinct start or end times among rows that are already saved, newest first.
 * Read-only: it never writes anything, so the history works on any device or browser straight away
 * and a new phone doesn't start with empty suggestions.
 */
export function recentTimesFromRows(
  rows: ReadonlyArray<{ startTime?: string | null; endTime?: string | null; createdAt?: string | null; date?: string | null }>,
  field: "startTime" | "endTime",
): string[] {
  const newestFirst = [...rows].sort(
    (a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || (b.date ?? "").localeCompare(a.date ?? ""),
  );
  return mergeRecentTimes(newestFirst.map((r) => r[field] ?? "").filter(Boolean));
}
