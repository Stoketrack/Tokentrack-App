import { useEffect, useMemo, useState } from "react";
import { ArrowUpDown, RotateCw } from "lucide-react";
import { useTokenTrack } from "@/lib/tokentrack/store";
import {
  HISTORY_RANGES,
  POPULAR_CURRENCIES,
  crossRate,
  currencyName,
  flagCountry,
  flagUrl,
  formatAmount,
  formatRate,
  loadHistory,
  loadRates,
  parseAmount,
  type HistoryResult,
  type LoadedRates,
  type RangeKey,
} from "@/lib/tokentrack/forex";

// Google-style palette, deliberately independent of the dark console theme.
const BLUE = "#1a73e8";
const INK = "#202124";
const GREY = "#5f6368";
const LINE = "#dadce0";

const stamp = (ms: number, dateOnly: boolean) =>
  new Date(ms).toLocaleString("en-GB", {
    timeZone: dateOnly ? "UTC" : "Asia/Manila",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(dateOnly ? {} : { hour: "2-digit", minute: "2-digit", hour12: false }),
  }) + (dateOnly ? "" : " PHT");

function Flag({ code }: { code: string }) {
  const country = flagCountry(code);
  const [failed, setFailed] = useState(false);
  if (!country || failed) {
    return (
      <span
        aria-hidden
        className="grid size-6 shrink-0 place-items-center rounded-full bg-[#e8f0fe] text-[9px] font-semibold text-[#1a73e8]"
      >
        {code.slice(0, 2)}
      </span>
    );
  }
  return (
    <img
      src={flagUrl(country)}
      alt=""
      aria-hidden
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-6 shrink-0 rounded-full border border-black/10 object-cover"
    />
  );
}

function CurrencyRow({
  side,
  code,
  amount,
  currencies,
  onAmount,
  onCode,
}: {
  side: "from" | "to";
  code: string;
  amount: string;
  currencies: string[];
  onAmount: (v: string) => void;
  onCode: (c: string) => void;
}) {
  const popular = POPULAR_CURRENCIES.filter((c) => currencies.includes(c));
  const rest = currencies.filter((c) => !popular.includes(c));
  const label = side === "from" ? "From" : "To";
  return (
    <div>
      <div className="flex items-stretch gap-2">
        <input
          aria-label={`${label} amount in ${code}`}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => onAmount(e.target.value)}
          className="h-14 min-w-0 flex-1 rounded-lg border bg-white px-3 text-2xl text-[#202124] outline-none focus:border-[#1a73e8] focus:ring-1 focus:ring-[#1a73e8]"
          style={{ borderColor: LINE }}
        />
        <div
          className="flex h-14 w-[46%] min-w-0 items-center gap-2 rounded-lg border bg-white pl-3 focus-within:border-[#1a73e8] focus-within:ring-1 focus-within:ring-[#1a73e8]"
          style={{ borderColor: LINE }}
        >
          <Flag code={code} />
          <select
            aria-label={`${label} currency`}
            value={code}
            onChange={(e) => onCode(e.target.value)}
            className="h-full min-w-0 flex-1 cursor-pointer bg-transparent pr-1 text-sm font-medium text-[#202124] outline-none"
          >
            {popular.length > 0 && (
              <optgroup label="Popular">
                {popular.map((c) => (
                  <option key={c} value={c}>
                    {c} — {currencyName(c)}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="All currencies">
              {rest.map((c) => (
                <option key={c} value={c}>
                  {c} — {currencyName(c)}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>
      <p className="mt-1 pl-1 text-xs" style={{ color: GREY }}>
        {currencyName(code)}
      </p>
    </div>
  );
}

function RateChart({ history, from, to }: { history: HistoryResult; from: string; to: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = history.points;
  const W = 520;
  const H = 150;
  const pad = { l: 6, r: 6, t: 12, b: 6 };
  const rates = pts.map((p) => p.rate);
  const lo = Math.min(...rates);
  const hi = Math.max(...rates);
  const span = hi - lo || hi * 0.01 || 1;
  const x = (i: number) => pad.l + (i / (pts.length - 1)) * (W - pad.l - pad.r);
  const y = (r: number) => pad.t + (1 - (r - lo) / span) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p.rate).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1).toFixed(1)} ${H} L${x(0).toFixed(1)} ${H} Z`;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const change = ((last.rate - first.rate) / first.rate) * 100;
  const shown = hover !== null ? pts[hover]! : last;

  return (
    <div>
      <p className="text-sm" style={{ color: INK }}>
        <span className="font-medium">{shown.date}</span>
        <span style={{ color: GREY }}>
          {" "}
          · 1 {from} = {formatRate(shown.rate)} {to}
        </span>
        {hover === null && (
          <span className="ml-2 text-xs font-medium" style={{ color: change >= 0 ? "#188038" : "#d93025" }}>
            {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(2)}% over the period
          </span>
        )}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 h-40 w-full touch-none"
        role="img"
        aria-label={`Exchange rate history, ${from} to ${to}`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          if (box.width <= 0) return;
          const ratio = (e.clientX - box.left) / box.width;
          setHover(Math.max(0, Math.min(pts.length - 1, Math.round(ratio * (pts.length - 1)))));
        }}
      >
        <defs>
          <linearGradient id="fxfill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={BLUE} stopOpacity="0.22" />
            <stop offset="100%" stopColor={BLUE} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#fxfill)" />
        <path d={line} fill="none" stroke={BLUE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" data-testid="fx-line" />
        {hover !== null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H} stroke={GREY} strokeDasharray="3 3" strokeWidth="1" />
            <circle cx={x(hover)} cy={y(pts[hover]!.rate)} r="4" fill={BLUE} stroke="#fff" strokeWidth="2" />
          </>
        )}
      </svg>
      <div className="flex justify-between text-[11px]" style={{ color: GREY }}>
        <span>{first.date}</span>
        <span>
          low {formatRate(lo)} · high {formatRate(hi)}
        </span>
        <span>{last.date}</span>
      </div>
    </div>
  );
}

/**
 * A currency converter in the style of Google's: two amounts, two currencies, a swap button, the
 * current rate with its source and update time, and a history chart.
 *
 * Rates are indicative market rates for reference. Nothing here is saved to TokenTrack or used to
 * recalculate any payout or balance.
 */
export function ForexConverter() {
  const { usdPhpRate, rateIsLive } = useTokenTrack();
  const [loaded, setLoaded] = useState<LoadedRates | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState("");

  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("PHP");
  const [fromText, setFromText] = useState("1");
  const [toText, setToText] = useState("");
  const [edited, setEdited] = useState<"from" | "to">("from");
  const [manualText, setManualText] = useState("");

  const [range, setRange] = useState<RangeKey>("1M");
  const [history, setHistory] = useState<{ state: "loading" | "ready" | "none"; data: HistoryResult | null }>({ state: "loading", data: null });

  useEffect(() => {
    let alive = true;
    void loadRates().then((r) => {
      if (!alive) return;
      setLoaded(r);
      setStatus(r ? "ready" : "unavailable");
    });
    return () => {
      alive = false;
    };
  }, []);

  const live = loaded?.table.rates ?? null;
  const manualRate = parseAmount(manualText);
  const rate = live ? crossRate(live, from, to) : manualRate && manualRate > 0 ? manualRate : null;
  const currencies = useMemo(() => (live ? Object.keys(live).sort() : POPULAR_CURRENCIES), [live]);

  useEffect(() => {
    if (!live || from === to) {
      setHistory({ state: "none", data: null });
      return;
    }
    let alive = true;
    setHistory({ state: "loading", data: null });
    void loadHistory(from, to, range).then((h) => {
      if (alive) setHistory(h ? { state: "ready", data: h } : { state: "none", data: null });
    });
    return () => {
      alive = false;
    };
  }, [live, from, to, range]);

  // What each box shows: the one being typed in keeps its text; the other is calculated from it.
  const fromVal = edited === "from" ? parseAmount(fromText) : rate && parseAmount(toText) !== null ? parseAmount(toText)! / rate : null;
  const toVal = edited === "to" ? parseAmount(toText) : rate && parseAmount(fromText) !== null ? parseAmount(fromText)! * rate : null;
  const fromShown = edited === "from" ? fromText : fromVal === null ? "" : formatAmount(fromVal);
  const toShown = edited === "to" ? toText : toVal === null ? "" : formatAmount(toVal);

  // Changing a currency keeps the amount in the top box and recalculates the bottom one.
  const keepTopAmount = () => {
    if (edited === "to") {
      setFromText(fromVal === null ? "" : formatAmount(fromVal).replace(/,/g, ""));
      setEdited("from");
    }
  };
  const swap = () => {
    keepTopAmount();
    setFrom(to);
    setTo(from);
  };
  const refresh = async () => {
    setRefreshing(true);
    const r = await loadRates({ force: true });
    setRefreshing(false);
    if (r) {
      setLoaded(r);
      setStatus("ready");
      setNote(r.stale ? "Couldn't reach the rate provider just now." : r.fromCache ? "Already up to date." : "Rates refreshed.");
    } else {
      setNote("Couldn't reach the rate providers.");
    }
  };

  const table = loaded?.table;
  return (
    <section
      aria-label="Currency converter"
      className="mx-auto w-full max-w-lg rounded-2xl bg-white p-5 shadow-lg ring-1 ring-black/5 sm:p-6"
      style={{ color: INK }}
    >
      <p className="text-sm" style={{ color: GREY }}>
        {fromVal !== null && toVal !== null ? `${formatAmount(fromVal)} ${currencyName(from)} equals` : "Enter an amount to convert"}
      </p>
      <p className="mt-0.5 text-3xl font-normal leading-tight" aria-live="polite">
        {fromVal !== null && toVal !== null ? `${formatAmount(toVal)} ${currencyName(to)}` : "—"}
      </p>
      <p className="mt-1 text-xs" style={{ color: GREY }}>
        {status === "loading" && "Loading exchange rates…"}
        {table &&
          (table.dateOnly
            ? `Rates for ${stamp(table.updatedAt, true)} · European Central Bank reference rates`
            : `Updated ${stamp(table.updatedAt, false)}`)}
        {table && !table.dateOnly && table.nextUpdateAt ? ` · next update ${stamp(table.nextUpdateAt, false)}` : ""}
      </p>

      {loaded?.stale && table && (
        <p className="mt-2 rounded-md bg-[#fef7e0] px-3 py-2 text-xs text-[#7a5b00]">
          Couldn't reach the rate provider, so these are the last saved rates from {stamp(table.updatedAt, table.dateOnly)}.
        </p>
      )}
      {status === "unavailable" && (
        <div className="mt-3 rounded-md bg-[#fef7e0] px-3 py-2 text-xs text-[#7a5b00]">
          <p>
            Live exchange rates aren't available right now (the rate providers couldn't be reached). Nothing is estimated —
            enter a rate yourself to convert.
          </p>
          <label className="mt-2 flex items-center gap-2">
            <span>
              1 {from} =
            </span>
            <input
              aria-label={`Your own rate: how many ${to} for 1 ${from}`}
              inputMode="decimal"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              className="h-8 w-28 rounded border bg-white px-2 text-sm text-[#202124] outline-none focus:border-[#1a73e8]"
              style={{ borderColor: LINE }}
            />
            <span>{to}</span>
          </label>
          <p className="mt-1">This is your own rate, not a market rate.</p>
        </div>
      )}

      <div className="relative mt-4 space-y-3">
        <CurrencyRow
          side="from"
          code={from}
          amount={fromShown}
          currencies={currencies}
          onAmount={(v) => {
            setEdited("from");
            setFromText(v);
          }}
          onCode={(c) => {
            keepTopAmount();
            setFrom(c);
          }}
        />
        <div className="flex justify-center">
          <button
            type="button"
            aria-label="Swap currencies"
            title="Swap currencies"
            onClick={swap}
            className="grid size-9 place-items-center rounded-full bg-[#e8f0fe] text-[#1a73e8] transition-colors hover:bg-[#d2e3fc]"
          >
            <ArrowUpDown className="size-4" />
          </button>
        </div>
        <CurrencyRow
          side="to"
          code={to}
          amount={toShown}
          currencies={currencies}
          onAmount={(v) => {
            setEdited("to");
            setToText(v);
          }}
          onCode={(c) => {
            keepTopAmount();
            setTo(c);
          }}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p aria-live="polite">
          {rate !== null ? (
            <>
              <span className="font-medium">
                1 {from} = {formatRate(rate)} {to}
              </span>
              <span className="ml-2 text-xs" style={{ color: GREY }}>
                1 {to} = {formatRate(1 / rate)} {from}
              </span>
            </>
          ) : status === "loading" ? null : (
            <span style={{ color: GREY }}>No rate for {from} → {to}.</span>
          )}
        </p>
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing || status === "loading"}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#1a73e8] hover:underline disabled:opacity-50"
        >
          <RotateCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} />
          Refresh rates
        </button>
      </div>
      {note && <p className="mt-1 text-xs" style={{ color: GREY }}>{note}</p>}

      {live && from !== to && (
        <div className="mt-4 border-t pt-4" style={{ borderColor: LINE }}>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide" style={{ color: GREY }}>
              Rate history
            </p>
            <div className="flex gap-1" role="tablist" aria-label="History range">
              {HISTORY_RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  role="tab"
                  aria-selected={range === r.key}
                  onClick={() => setRange(r.key)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                    range === r.key ? "bg-[#e8f0fe] text-[#1a73e8]" : "text-[#5f6368] hover:bg-[#f1f3f4]"
                  }`}
                >
                  {r.key}
                </button>
              ))}
            </div>
          </div>
          {history.state === "loading" && (
            <p className="py-10 text-center text-xs" style={{ color: GREY }}>
              Loading history…
            </p>
          )}
          {history.state === "none" && (
            <p className="py-8 text-center text-xs" style={{ color: GREY }}>
              A history chart isn't available for {from} → {to} right now. (Daily history comes from European Central
              Bank reference rates, which cover about 30 major currencies.)
            </p>
          )}
          {history.state === "ready" && history.data && <RateChart history={history.data} from={from} to={to} />}
        </div>
      )}

      <div className="mt-4 space-y-1 border-t pt-3 text-[11px] leading-snug" style={{ borderColor: LINE, color: GREY }}>
        {table && (
          <p>
            Source:{" "}
            <a href={table.provider.url} target="_blank" rel="noreferrer" className="text-[#1a73e8] hover:underline">
              {table.provider.name}
            </a>
            {table.provider.name === "ExchangeRate-API" && " · Rates by Exchange Rate API"}
            {history.state === "ready" && " · history: European Central Bank via Frankfurter"}
          </p>
        )}
        <p>
          <span className="font-medium" style={{ color: INK }}>
            Indicative market rates, for reference only.
          </span>{" "}
          They are not the rate you get on a payout, and nothing here changes any TokenTrack record — each payout keeps
          the rate it was saved with.
        </p>
        <p>
          TokenTrack's own peso display rate: ₱{formatRate(usdPhpRate)} per US$ ({rateIsLive ? "live" : "offline estimate"}).
        </p>
      </div>
    </section>
  );
}
