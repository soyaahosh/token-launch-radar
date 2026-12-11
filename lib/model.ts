// The valuation model: what would this protocol's token be worth if it launched today?
//
// Anchor: the snapshot's own live tokens. 129 protocols carry both a market cap and TVL, so the
// market itself prices "one dollar of TVL" per category. We take each category's median
// mcap/TVL multiple, shrink it toward the global median by sample size (a category with three
// comps should not shout), and apply it to a pre-token protocol's TVL. Then four adjustments,
// each from the snapshot's own figures:
//
//   implied = tvl x category_multiple x capture x size x momentum x age x breadth
//
// capture   A token captures fees, not the vault. Curators/allocators sit on other people's
//           assets, so their multiple is discounted hard; a DEX or perp venue owns its flow.
// size      Mega-TVL protocols trade at lower multiples than small ones (the comps say so):
//           multiple scales by (100M / tvl)^0.08, clamped.
// momentum  7-day TVL change through tanh: +25% in a week is a strong signal, +4,000% is a
//           data artefact, and tanh treats them accordingly. Range 0.68x..1.32x.
// age       How long it has run recording no token. Under ~3 months is unproven (0.78x),
//           6-24 months is the classic pre-launch window (1.0x), past ~4 years tokenless it
//           increasingly looks like a business that will never issue one (down to 0.66x).
// breadth   Each extra chain is distribution a launch can sell into: +3% per doubling, cap 1.15x.
//
// The low/high band re-runs the same arithmetic at the category's 25th/75th percentile multiple.
// Conviction (0-100) is a separate, deliberately non-price score: how much this looks like a
// protocol actually heading for a launch (size, growth, age window, breadth, category habit).
// No protocol name is special-cased anywhere; the same function scores every row.

import { ageDays, recordsNoToken, type Snapshot, type SnapshotProtocol } from './snapshot.ts';

export const MODEL_VERSION = 'comps-2';

/** How much of a category's TVL a token plausibly captures, by what the protocol actually does.
 *  1.0 = owns its flow (venues, lending books). Curators/allocators direct other people's money
 *  for a fee slice, so the same TVL supports a far smaller token. */
const CAPTURE: Record<string, number> = {
  'Risk Curators': 0.22,
  'Onchain Capital Allocator': 0.3,
  RWA: 0.45,
  'Stablecoin Wrapper': 0.15,
  CDP: 0.55,
  'Dual-Token Stablecoin': 0.5,
  Yield: 0.6,
  'Yield Aggregator': 0.55,
  'Liquidity Manager': 0.5,
  'Leveraged Farming': 0.55,
  Farm: 0.5,
  'Staking Pool': 0.4,
  'Governance Incentives': 0.7,
  Insurance: 0.6,
  'Crypto Card Issuer': 0.8,
  'OTC Marketplace': 0.9,
  'Prediction Market': 1.15,
  Derivatives: 1.1,
  Dexs: 1.0,
  Lending: 1.0,
  Restaking: 0.95,
  'Collateral Markets': 0.95,
  'Basis Trading': 0.85,
  'CDP Manager': 0.7,
  Chain: 0.85,
  Payments: 0.8,
  CeDeFi: 0.75,
};
const CAPTURE_DEFAULT = 0.75;

/** Categories whose token, if it ever comes, is structurally unlikely to be a farmable launch:
 *  used only in the conviction score, never in the price. */
const LAUNCH_HABIT: Record<string, number> = {
  Derivatives: 1.0, Dexs: 0.95, Lending: 0.9, Restaking: 0.95, 'Collateral Markets': 0.95,
  'Prediction Market': 0.9, Yield: 0.8, 'Basis Trading': 0.8, 'Onchain Capital Allocator': 0.65,
  'Risk Curators': 0.45, RWA: 0.5, CDP: 0.7, Chain: 0.85, Payments: 0.7, Insurance: 0.65,
};

/** One category's comparable-token evidence, derived from the snapshot at run time. */
export interface CategoryComps {
  category: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  /** Median shrunk toward the global median: weight n/(n+6). */
  shrunk: number;
}

export interface Comps {
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  liveWithMcap: number;
  byCategory: Map<string, CategoryComps>;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[at]!;
}
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Build the comparable set: every protocol whose token trades with a recorded market cap. */
export function buildComps(snapshot: Snapshot): Comps {
  const all: number[] = [];
  const perCat = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const multiple = clamp(p.mcap_usd / p.tvl_usd, 0.001, 25);
    all.push(multiple);
    if (p.category !== null) {
      const list = perCat.get(p.category) ?? [];
      list.push(multiple);
      perCat.set(p.category, list);
    }
  }
  all.sort((a, b) => a - b);
  const globalMedian = percentile(all, 0.5);
  const byCategory = new Map<string, CategoryComps>();
  for (const [category, values] of perCat) {
    values.sort((a, b) => a - b);
    const median = percentile(values, 0.5);
    // Strong shrinkage: a category with one or two live tokens (a single HYPE-scale outlier)
    // must not set the multiple for every pre-token protocol in it.
    const weight = values.length / (values.length + 12);
    byCategory.set(category, {
      category,
      n: values.length,
      median,
      p25: percentile(values, 0.25),
      p75: percentile(values, 0.75),
      shrunk: median * weight + globalMedian * (1 - weight),
    });
  }
  return {
    globalMedian,
    globalP25: percentile(all, 0.25),
    globalP75: percentile(all, 0.75),
    liveWithMcap: all.length,
    byCategory,
  };
}

/** The age adjustment: unproven when brand new, prime in the 6-24 month window, fading after. */
export function ageMultiplier(age: number | null): number {
  if (age === null) return 0.9;
  if (age < 90) return 0.78 + (age / 90) * 0.14;
  if (age < 180) return 0.92 + ((age - 90) / 90) * 0.08;
  if (age <= 730) return 1.0;
  if (age <= 1460) return 1.0 - ((age - 730) / 730) * 0.18;
  return Math.max(0.66, 0.82 - ((age - 1460) / 730) * 0.08);
}

/** 7-day TVL momentum through tanh, so a +4,000% artefact cannot buy the top rank. */
export function momentumMultiplier(change7d: number | null): number {
  if (change7d === null) return 0.97;
  return 1 + 0.32 * Math.tanh(change7d / 25);
}

export interface Valuation {
  implied: number;
  low: number;
  high: number;
  multiple: number;
  compsN: number;
  capture: number;
  sizeMult: number;
  momentumMult: number;
  ageMult: number;
  breadthMult: number;
  ageDays: number | null;
  conviction: number;
}

/** Value one pre-token protocol. Pure arithmetic on the snapshot's figures; see header. */
export function valueProtocol(p: SnapshotProtocol, snapshot: Snapshot, comps: Comps): Valuation {
  const cat = p.category === null ? undefined : comps.byCategory.get(p.category);
  const multiple = clamp(cat?.shrunk ?? comps.globalMedian, 0.02, 1.0);
  const lowMultiple = Math.min(
    clamp(cat ? cat.p25 * 0.6 + comps.globalP25 * 0.4 : comps.globalP25, 0.01, 1.2),
    multiple * 0.55,
  );
  const highMultiple = Math.max(
    clamp(cat ? cat.p75 * 0.6 + comps.globalP75 * 0.4 : comps.globalP75, 0.03, 2.5),
    multiple * 1.8,
  );
  const capture = CAPTURE[p.category ?? ''] ?? CAPTURE_DEFAULT;
  const sizeMult = clamp(Math.pow(100_000_000 / Math.max(p.tvl_usd, 1), 0.08), 0.72, 1.28);
  const momentumMult = momentumMultiplier(p.change_7d);
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageMult = ageMultiplier(age);
  const breadthMult = clamp(1 + 0.03 * Math.log2(Math.max(1, p.chains.length)), 1, 1.15);
  const rest = capture * sizeMult * momentumMult * ageMult * breadthMult;
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * rest));
  const low = Math.min(implied, Math.max(1, Math.round(p.tvl_usd * lowMultiple * rest)));
  const high = Math.max(implied, Math.round(p.tvl_usd * highMultiple * rest));

  // Conviction: does this look like a launch in waiting? Five 0..1 signals, weighted.
  const sizeScore = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.6, 0, 1);
  const growthScore = p.change_7d === null ? 0.4 : clamp(0.5 + 0.5 * Math.tanh(p.change_7d / 20), 0, 1);
  const ageScore = age === null ? 0.5 : clamp(ageMult, 0, 1);
  const breadthScore = clamp(Math.log2(Math.max(1, p.chains.length)) / 4, 0, 1);
  const habitScore = LAUNCH_HABIT[p.category ?? ''] ?? 0.6;
  const conviction = Math.round(
    100 * (0.3 * sizeScore + 0.22 * growthScore + 0.2 * ageScore + 0.1 * breadthScore + 0.18 * habitScore),
  );

  return {
    implied, low, high, multiple, compsN: cat?.n ?? 0, capture, sizeMult,
    momentumMult, ageMult, breadthMult, ageDays: age, conviction,
  };
}

/** Categories that are another protocol's wrapper, an exchange, or a bridge: never ranked early.
 *  Mirrors the house watchlist rule; watchlist slugs are ranked regardless (the floor). */
const NEVER_EARLY = new Set([
  'CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Stablecoin Wrapper', 'Anchor BTC', 'Decentralized BTC',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a non-watchlist protocol belongs on the radar's early board at all. */
export function isEarlyCandidate(p: SnapshotProtocol): boolean {
  return (
    recordsNoToken(p) &&
    !(p.category !== null && NEVER_EARLY.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}
