// Farm plans: what a reader actually does, per protocol, with what it costs and how long it takes.
//
// A plan is built from the protocol's own snapshot row (category, chains, TVL, age) and a
// category playbook: the concrete on-chain actions that category rewards (supply/borrow for
// lending, LP + routed volume for a DEX, margin + volume for perps, vault deposits for
// allocators...). Capital is tiered so a small wallet and a large one both get a usable number,
// and every plan ends with the same honest tail: no token is promised, records-no-token is not
// proof, and size so a zero is survivable. No step names a URL or promises an airdrop.

import type { SnapshotProtocol } from './snapshot.ts';

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The board.json string for one step: action, cost and time in one line. */
export function stepLine(step: FarmStep): string {
  return `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
}

const money = (n: number): string => `$${n.toLocaleString('en-US')}`;

/** Capital tiers scaled to the protocol: deep TVL absorbs size, thin TVL punishes it. */
function capitalTiers(tvl: number): { test: number; core: number; whale: number } {
  if (tvl >= 500_000_000) return { test: 1_000, core: 10_000, whale: 50_000 };
  if (tvl >= 100_000_000) return { test: 500, core: 5_000, whale: 25_000 };
  if (tvl >= 25_000_000) return { test: 250, core: 2_500, whale: 10_000 };
  return { test: 100, core: 1_000, whale: 5_000 };
}

function chainList(p: SnapshotProtocol): string {
  if (p.chains.length === 0) return 'its main chain';
  if (p.chains.length === 1) return p.chains[0]!;
  return `${p.chains[0]} first, then ${p.chains.slice(1, 3).join(' and ')}`;
}

interface Playbook {
  /** The core position, in the category's own terms. */
  core: (name: string, core: number) => string;
  /** The activity loop that builds a usage record. */
  loop: (name: string) => string;
  /** The specific risk to name for this category. */
  risk: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Lending: {
    core: (n, c) => `Supply ${money(c)} of a blue-chip asset (ETH or a major stablecoin) into ${n}'s largest market and borrow back 30-50% against it, so you hold both a supply and a borrow record`,
    loop: (n) => `Keep utilisation healthy: top up collateral if health factor falls under 1.6, and add one smaller position in a second ${n} market so the record is not single-market`,
    risk: 'liquidation if collateral falls fast; keep the borrow modest and alarms on',
  },
  Dexs: {
    core: (n, c) => `Provide ${money(c)} of liquidity to one of ${n}'s deepest pools (a major pair, not an exotic one) and leave it earning fees`,
    loop: (n) => `Route real swaps through ${n} weekly (rebalances you would do anyway) so volume, not just LP size, is on the record; claim and re-add fees monthly`,
    risk: 'impermanent loss on volatile pairs; majors-only pools keep it boring',
  },
  Derivatives: {
    core: (n, c) => `Fund a margin account on ${n} with ${money(c)} and open a small, hedged position (delta-neutral against spot you already hold) rather than a directional bet`,
    loop: (n) => `Build volume in slices: a few trades a week at modest leverage beats one liquidation; keep margin ratio above 25% and withdraw profits to spot regularly`,
    risk: 'liquidation and funding-rate bleed; the hedge is the point, not the PnL',
  },
  'Prediction Market': {
    core: (n, c) => `Deposit ${money(c)} and take small positions in ${n}'s highest-volume markets where you have an actual view; size each under 5% of the deposit`,
    loop: (n) => `Stay active across market types (sports, politics, crypto) and provide limit-order liquidity on both sides of one liquid market to log maker activity too`,
    risk: 'binary outcomes; treat the deposit as tuition, never rent money',
  },
  Restaking: {
    core: (n, c) => `Stake ${money(c)} of ETH or LST into ${n} and delegate to an operator with a clean slashing record; pick one or two services, not all of them`,
    loop: (n) => `Leave it staked and check operator/service changes monthly; restaking records reward duration, so churn only resets your clock`,
    risk: 'slashing and stacked smart-contract risk; duration is the strategy',
  },
  'Collateral Markets': {
    core: (n, c) => `Deposit ${money(c)} of collateral into ${n}, delegate to a well-run operator and opt into one or two networks rather than spreading across all of them`,
    loop: (n) => `Hold through at least one full reward epoch and re-check operator performance before adding size; early, sticky collateral is what these systems remember`,
    risk: 'slashing plus lockup illiquidity; only stake what you can leave for months',
  },
  'Risk Curators': {
    core: (n, c) => `Deposit ${money(c)} into a vault ${n} curates on a major lending market, choosing the vault whose strategy you can actually explain (collateral, caps, curator fee)`,
    loop: (n) => `Hold through a full quarter and add on dips rather than hopping vaults; curator points, where they exist, usually weight time-in-vault over deposits churned`,
    risk: 'you are trusting the curator\'s risk calls; read the vault\'s market list before sizing',
  },
  'Onchain Capital Allocator': {
    core: (n, c) => `Deposit ${money(c)} into ${n}'s flagship vault (the one with the longest track record, not the highest advertised yield)`,
    loop: (n) => `Let it compound for 60-90 days minimum, then split a second, smaller deposit into a different strategy vault so your record covers more than one product`,
    risk: 'strategy and counterparty risk inside the vault; yield above market is a warning, not a gift',
  },
  RWA: {
    core: (n, c) => `Complete ${n}'s onboarding (KYC where required) and buy ${money(c)} of its tokenised treasury/credit product; keep the paperwork, it is part of the record`,
    loop: (n) => `Reinvest distributions instead of withdrawing, and hold across at least two distribution cycles so the account reads as a holder, not a tourist`,
    risk: 'issuer and redemption risk, plus possible lockups; this is a regulated product, not a farm toy',
  },
  Yield: {
    core: (n, c) => `Deposit ${money(c)} into ${n}'s main yield position and let it accrue; avoid leveraged loops until you have watched one full rate cycle`,
    loop: (n) => `Compound weekly and keep a simple log of rates; if the yield source is points rather than cash, treat the position as an option ticket and size it that way`,
    risk: 'yield can be incentive emissions that stop; know what actually pays you',
  },
  'Yield Aggregator': {
    core: (n, c) => `Deposit ${money(c)} into ${n}'s largest stablecoin or ETH vault and let the auto-compounder run`,
    loop: (n) => `Add a second vault on another chain after a month; aggregators remember multi-product, multi-chain users when they design distributions`,
    risk: 'stacked contract risk across every strategy the vault touches',
  },
  'Basis Trading': {
    core: (n, c) => `Deposit ${money(c)} into ${n}'s delta-neutral vault; you are buying the funding-rate carry, so check the 30-day realised yield, not the headline APY`,
    loop: (n) => `Hold through a funding regime change (that is when tourists leave) and add only if realised yield stays positive after fees`,
    risk: 'negative funding and exchange counterparty risk sit inside the vault',
  },
  CDP: {
    core: (n, c) => `Open a vault on ${n} with ${money(c)} of collateral at a conservative ratio (above 200%) and mint a modest amount of its stablecoin`,
    loop: (n) => `Use the minted stablecoin inside the ecosystem (a pool or lending market) instead of selling it, and keep the ratio topped up through volatility`,
    risk: 'liquidation on a fast drawdown; conservative ratio or do not bother',
  },
  Chain: {
    core: (n, c) => `Bridge ${money(c)} onto ${n} and use its flagship apps: one DEX trade, one lending deposit, one mint or quest if offered`,
    loop: (n) => `Transact weekly in small amounts across different apps; chain-level distributions reward breadth and consistency over one big bridge`,
    risk: 'bridge risk on the way in and out; keep the bulk of funds off a young chain',
  },
  Payments: {
    core: (n, c) => `Set up ${n} properly (account, channels or wallet as it requires) and route ${money(c)} of real payments through it over a month`,
    loop: (n) => `Use it for genuine recurring flows rather than wash volume; payment networks can tell the difference and design rewards accordingly`,
    risk: 'custody and channel-liquidity quirks; start small until the flow is boring',
  },
};

const GENERIC: Playbook = {
  core: (n, c) => `Deposit ${money(c)} into ${n}'s flagship product (the position with the deepest liquidity and longest history, not the highest advertised yield)`,
  loop: (n) => `Use ${n} weekly in the way it is meant to be used, and add a second product or market after the first month so the record shows breadth`,
  risk: 'smart-contract risk on a young protocol; size for a total loss',
};

/** Build the 7-step farm plan for one protocol. */
export function farmPlan(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const book = PLAYBOOKS[p.category ?? ''] ?? GENERIC;
  const tiers = capitalTiers(p.tvl_usd);
  const chains = chainList(p);
  const ageNote =
    age === null
      ? 'its listing date is unrecorded, so treat its track record as unproven'
      : age < 180
        ? `it has only run about ${Math.max(1, Math.round(age / 30))} months recording no token, so early-user records are still cheap to build`
        : `it has run about ${(age / 365).toFixed(1)} years recording no token, so a launch, if it comes, rewards people already inside`;
  return [
    {
      text: `Verify before funding: confirm ${p.name}'s official app and contracts from two independent sources, and note ${ageNote}`,
      cost: '$0, plus gas to approve later',
      time: '30 minutes',
    },
    {
      text: `Set up a dedicated wallet, fund it on ${chains}, and run a ${money(tiers.test)} test position through the full deposit-withdraw cycle first`,
      cost: `${money(tiers.test)} test capital, returned if the exit works`,
      time: '1 hour',
    },
    {
      text: book.core(p.name, tiers.core),
      cost: `${money(tiers.core)} core capital (scale to ${money(tiers.whale)} only if the position is boringly safe)`,
      time: '1-2 hours to enter',
    },
    {
      text: book.loop(p.name),
      cost: 'gas only, roughly $5-40 a month depending on chain',
      time: '15 minutes a week',
    },
    {
      text: `Diversify the record: use a second ${p.name} product${p.chains.length > 1 ? ` and repeat the core position on ${p.chains[1]}` : ' or market'}, and complete any official quests, roles or testnet tasks it offers`,
      cost: `${money(Math.round(tiers.core / 4))} satellite capital`,
      time: '2-3 hours, spread over a month',
    },
    {
      text: `Hold and review monthly: check TVL trend, audits and team updates; add on strength, cut if TVL halves or the team goes quiet for a quarter`,
      cost: '$0',
      time: '30 minutes a month, 3-12 month horizon',
    },
    {
      text: `Risk first: ${book.risk}. ${p.name} records no token today; none is promised, and any future distribution is the team's choice, so size every step so a zero is survivable`,
      cost: 'whatever you sized above; assume it can go to zero',
      time: 'decide before step 3, not after',
    },
  ];
}
