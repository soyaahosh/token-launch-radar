// Board assembly: which protocols get ranked, in what order, and what the dashboard receives.
//
// The board is every watchlist slug (the floor) plus the strongest early candidates below it,
// ranked by implied value. Live-token protocols are never ranked: they are carried separately
// as the market's own prices, which is also where the model's multiples came from.

import { farmPlan, stepLine, type FarmStep } from './farm.ts';
import {
  buildComps, isEarlyCandidate, MODEL_VERSION, valueProtocol,
  type CategoryComps, type Valuation,
} from './model.ts';
import { recordsNoToken, type Snapshot, type SnapshotProtocol } from './snapshot.ts';

/** Board size: the 40 watchlist rows plus early finds. Big enough to be a radar, small enough
 *  that every row's farm plan stays specific. */
export const BOARD_ROWS = 220;
/** Live-token reference rows shown beside the board. */
export const LIVE_ROWS = 24;

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'records-no-token';
  on_watchlist: boolean;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  conviction: number;
  model: {
    category_multiple: number;
    comps_n: number;
    capture: number;
    size_multiplier: number;
    momentum_multiplier: number;
    age_multiplier: number;
    breadth_multiplier: number;
  };
  farm_steps: string[];
}

export interface RadarRow extends Omit<BoardRow, 'farm_steps'> {
  farm_plan: FarmStep[];
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  universe: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_with_mcap: number;
  global_median_multiple: number;
  comps: CategoryComps[];
  rows: RadarRow[];
  live: LiveRow[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function toRow(p: SnapshotProtocol, v: Valuation, onWatchlist: boolean): RadarRow {
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: v.ageDays,
    token_status: 'records-no-token',
    on_watchlist: onWatchlist,
    implied_value_usd: v.implied,
    implied_low_usd: v.low,
    implied_high_usd: v.high,
    conviction: v.conviction,
    model: {
      category_multiple: round4(v.multiple),
      comps_n: v.compsN,
      capture: v.capture,
      size_multiplier: round4(v.sizeMult),
      momentum_multiplier: round4(v.momentumMult),
      age_multiplier: round4(v.ageMult),
      breadth_multiplier: round4(v.breadthMult),
    },
    farm_plan: farmPlan(p, v.ageDays),
  };
}

/** Score the universe, rank the board, and package everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = buildComps(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const scored = new Map<string, RadarRow>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) scored.set(slug, toRow(p, valueProtocol(p, snapshot, comps), true));
  }
  const early = snapshot.protocols
    .filter((p) => !watchlist.has(p.slug) && isEarlyCandidate(p))
    .map((p) => toRow(p, valueProtocol(p, snapshot, comps), false))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (const row of early) {
    if (scored.size >= BOARD_ROWS) break;
    scored.set(row.slug, row);
  }

  const rows = [...scored.values()].sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || b.conviction - a.conviction || a.slug.localeCompare(b.slug),
  );
  rows.forEach((row, i) => { row.rank = i + 1; });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug, name: p.name, symbol: p.symbol, category: p.category,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!,
      multiple: round4(p.tvl_usd > 0 ? p.mcap_usd! / p.tvl_usd : 0),
      change_7d: p.change_7d,
    }));

  const board: BoardRow[] = rows.map(({ farm_plan, ...rest }) => ({
    ...rest,
    farm_steps: farm_plan.map(stepLine),
  }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    universe: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    early_size: rows.filter((r) => !r.on_watchlist).length,
    live_with_mcap: comps.liveWithMcap,
    global_median_multiple: round4(comps.globalMedian),
    comps: [...comps.byCategory.values()]
      .filter((c) => c.n >= 3)
      .sort((a, b) => b.n - a.n)
      .map((c) => ({ ...c, median: round4(c.median), p25: round4(c.p25), p75: round4(c.p75), shrunk: round4(c.shrunk) })),
    rows,
    live,
  };
  return { board, radar };
}

/** The dashboard's data file: one global, no network, deterministic bytes. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** Self-check against the gate's board rules; returns the first issue, or null when clean. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, gate wants 100-4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) if (!known.has(row.slug)) return `slug ${row.slug} is not in the snapshot`;
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    const row = byRank[i]!;
    if (row.rank !== i + 1) return `ranks are not exactly 1..N (rank ${row.rank} at position ${i + 1})`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug}: implied value is not a positive whole number`;
    if (i > 0 && row.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `implied value rises at rank ${row.rank}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${row.slug}: a farm step is ${len} characters`;
    }
  }
  return null;
}
