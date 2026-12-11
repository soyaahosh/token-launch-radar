// Token Launch Radar dashboard. Reads window.RADAR (data.js, written by main.ts from the same
// board as board.json) and renders three views: the pre-token board, the live tokens it was
// priced against, and the model itself. No network: every byte shown is already in data.js.
//
// Screenshot states are plain query parameters, so the three handed-in shots are this page:
//   ?view=board                          the ranked board
//   ?view=detail&slug=<slug>             one protocol's detail drawer over the board
//   ?view=filtered&category=<category>   the board filtered (segment=early|watchlist too)
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !app) return;

  var params = new URLSearchParams(window.location.search);
  var state = {
    tab: params.get('view') === 'live' ? 'live' : params.get('view') === 'model' ? 'model' : 'board',
    q: params.get('q') || '',
    category: params.get('category') || 'all',
    segment: params.get('segment') || 'all',
    sort: 'rank',
    dir: 1,
    selected: params.get('view') === 'detail' ? params.get('slug') : null,
  };

  /* ---------- formatting ---------- */
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 30) return Math.round(days / 30) + ' mo';
    return days + ' d';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  var maxImplied = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;

  /* ---------- header ---------- */
  function header() {
    var top = DATA.rows[0];
    return '<div class="masthead"><div>' +
      '<div class="eyebrow">Pre-token radar · snapshot ' + esc(DATA.as_of) + '</div>' +
      '<h1>Token Launch <span class="thin">Radar</span></h1>' +
      '<p class="sub">Protocols that <b>record no token yet</b>, ranked by what that token would ' +
      'plausibly be worth if it launched today — priced from the ' + DATA.live_with_mcap +
      ' live tokens in the same snapshot, with a concrete farm plan for every row.</p></div>' +
      '<div class="stats">' +
      '<div class="stat"><div class="v">' + DATA.board_size + '</div><div class="k">ranked pre-token</div></div>' +
      '<div class="stat"><div class="v"><em>' + DATA.watchlist_size + '</em> + ' + DATA.early_size + '</div><div class="k">watchlist + early finds</div></div>' +
      '<div class="stat"><div class="v">' + usd(top ? top.implied_value_usd : 0) + '</div><div class="k">top implied · ' + esc(top ? top.name : '') + '</div></div>' +
      '<div class="stat"><div class="v">' + DATA.global_median_multiple.toFixed(2) + 'x</div><div class="k">median live mcap / TVL</div></div>' +
      '</div></div>' +
      '<div class="method"><b>How the value is derived:</b> <span class="formula">implied = TVL × category multiple × capture × size × momentum × age × breadth</span>. ' +
      'The multiple is the median market-cap/TVL of live tokens in the same category (shrunk toward the global median when a category has few comps); ' +
      'capture discounts curators and allocators who sit on other people\'s assets; age rewards the 6–24 month pre-launch window and fades for protocols ' +
      'tokenless for years. Live tokens are never ranked — they are the yardstick, shown on their own tab. ' +
      'Implied value is this radar\'s claim, not a promise: a protocol recording no token may never issue one.</div>';
  }

  /* ---------- toolbar ---------- */
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }
  function toolbar() {
    var tabs = [['board', 'Pre-token board'], ['live', 'Live tokens · the yardstick'], ['model', 'Model & comps']]
      .map(function (t) {
        return '<button data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' + t[1] + '</button>';
      }).join('');
    var filters = '';
    if (state.tab === 'board') {
      var opts = ['<option value="all">All categories</option>'].concat(categories().map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      })).join('');
      var segs = [['all', 'All rows'], ['watchlist', 'Watchlist'], ['early', 'Early finds']].map(function (s) {
        return '<button data-seg="' + s[0] + '" aria-pressed="' + (state.segment === s[0]) + '">' + s[1] + '</button>';
      }).join('');
      filters = '<div class="filters"><input type="search" id="q" placeholder="Search protocol…" value="' + esc(state.q) + '">' +
        '<select id="cat">' + opts + '</select><div class="seg">' + segs + '</div>' +
        '<span class="count" id="count"></span></div>';
    }
    return '<div class="toolbar"><div class="tabs" role="tablist">' + tabs + '</div>' + filters + '</div>';
  }

  /* ---------- board ---------- */
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.segment === 'watchlist' && !r.on_watchlist) return false;
      if (state.segment === 'early' && r.on_watchlist) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (av === null || av === undefined) av = -Infinity;
      if (bv === null || bv === undefined) bv = -Infinity;
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv) || a.rank - b.rank;
    });
    return rows;
  }
  function th(label, key, cls) {
    var arrow = state.sort === key ? ' <span class="arrow">' + (state.dir === 1 ? '▲' : '▼') + '</span>' : '';
    return '<th class="' + (cls || '') + '"><button data-sort="' + key + '">' + label + arrow + '</button></th>';
  }
  function boardView() {
    var rows = visibleRows();
    var head = '<thead><tr>' + th('#', 'rank', 'l') + th('Protocol', 'name', 'l') +
      th('Category', 'category', 'l hide-sm') + th('TVL', 'tvl_usd') + th('7d TVL', 'change_7d') +
      th('Age', 'age_days', 'hide-sm') + th('Implied value', 'implied_value_usd') +
      th('Band', 'implied_low_usd', 'hide-sm') + th('Conviction', 'conviction') + '</tr></thead>';
    var body = rows.map(function (r) {
      var chgCls = r.change_7d === null ? 'flat' : r.change_7d > 0.5 ? 'up' : r.change_7d < -0.5 ? 'down' : 'flat';
      var badge = r.on_watchlist
        ? '<span class="badge watch">watchlist</span>'
        : '<span class="badge early">early find</span>';
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td class="l proto"><div class="name">' + esc(r.name) + badge + '</div><div class="slug">' + esc(r.slug) +
        ' · ' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + '</div></td>' +
        '<td class="l cat hide-sm">' + esc(r.category || '—') + '</td>' +
        '<td>' + usd(r.tvl_usd) + '</td>' +
        '<td class="chg ' + chgCls + '">' + pct(r.change_7d) + '</td>' +
        '<td class="hide-sm">' + age(r.age_days) + '</td>' +
        '<td><div class="implied">' + usd(r.implied_value_usd) + '</div>' +
        '<div class="bar"><i style="width:' + Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImplied))) + '%"></i></div></td>' +
        '<td class="band hide-sm">' + usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) + '</td>' +
        '<td><span class="conv"><span class="meter"><i style="width:' + r.conviction + '%"></i></span><b>' + r.conviction + '</b></span></td>' +
        '</tr>';
    }).join('');
    if (!rows.length) body = '<tr><td colspan="9" class="empty">No protocols match this filter. Clear the search or pick another category.</td></tr>';
    return '<div class="boardwrap"><table>' + head + '<tbody>' + body + '</tbody></table></div>' +
      '<p class="count" style="margin-top:10px">Click any row for the full model breakdown and farm plan. ' +
      'Band = the same arithmetic at the category\'s 25th/75th percentile live multiple. ' +
      'Conviction scores launch-readiness (size, growth, age window, breadth, category habit), not price.</p>';
  }

  /* ---------- live tokens ---------- */
  function liveView() {
    var body = DATA.live.map(function (r, i) {
      var chgCls = r.change_7d === null ? 'flat' : r.change_7d > 0.5 ? 'up' : r.change_7d < -0.5 ? 'down' : 'flat';
      return '<tr><td class="rank">' + (i + 1) + '</td>' +
        '<td class="l proto"><div class="name">' + esc(r.name) +
        (r.symbol ? ' <span class="badge early">' + esc(r.symbol) + '</span>' : '') + '</div>' +
        '<div class="slug">' + esc(r.slug) + '</div></td>' +
        '<td class="l cat">' + esc(r.category || '—') + '</td>' +
        '<td>' + usd(r.tvl_usd) + '</td><td class="implied">' + usd(r.mcap_usd) + '</td>' +
        '<td>' + r.multiple.toFixed(2) + 'x</td>' +
        '<td class="chg ' + chgCls + '">' + pct(r.change_7d) + '</td></tr>';
    }).join('');
    return '<div class="boardwrap"><table><thead><tr><th class="l">#</th><th class="l">Protocol</th>' +
      '<th class="l">Category</th><th>TVL</th><th>Market cap</th><th>mcap / TVL</th><th>7d TVL</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>' +
      '<p class="count" style="margin-top:10px">These tokens already trade, so they are never ranked on the board. ' +
      'They are the comparable set: the board\'s multiples are medians of exactly these mcap/TVL ratios, per category.</p>';
  }

  /* ---------- model view ---------- */
  function modelView() {
    var comps = DATA.comps.map(function (c) {
      return '<tr><td class="l">' + esc(c.category) + '</td><td>' + c.n + '</td><td>' + c.median.toFixed(2) +
        'x</td><td>' + c.p25.toFixed(2) + 'x</td><td>' + c.p75.toFixed(2) + 'x</td><td><b>' +
        c.shrunk.toFixed(2) + 'x</b></td></tr>';
    }).join('');
    return '<div class="modelgrid"><div class="card"><h3>Category multiples from live tokens</h3>' +
      '<p>Median market-cap/TVL of the snapshot\'s live tokens, per category, <b>shrunk toward the global median (' +
      DATA.global_median_multiple.toFixed(2) + 'x)</b> by sample size so one outlier cannot price a whole category. ' +
      'Categories with fewer than three live comps lean mostly on the global median.</p>' +
      '<table><thead><tr><th class="l">Category</th><th>Comps</th><th>Median</th><th>p25</th><th>p75</th><th>Used</th></tr></thead>' +
      '<tbody>' + comps + '</tbody></table></div>' +
      '<div class="card"><h3>The adjustments</h3>' +
      '<p><b>Capture.</b> A token captures fees, not the vault. Risk curators and capital allocators direct other ' +
      'people\'s assets, so their TVL is discounted to 0.22–0.30x before pricing; venues that own their flow keep ~1.0x.</p>' +
      '<p><b>Size.</b> Mega-TVL protocols trade at lower multiples than small ones in the comps, so the multiple scales ' +
      'by (100M / TVL)<sup>0.08</sup>, clamped to 0.72–1.28x.</p>' +
      '<p><b>Momentum.</b> 7-day TVL change through tanh: +25% in a week earns ~1.24x, a +4,000% data artefact earns no ' +
      'more than +100% does. Missing data is a small penalty, not a zero.</p>' +
      '<p><b>Age.</b> Under three months is unproven (0.78x); 6–24 months recording no token is the classic pre-launch ' +
      'window (1.0x); past four years it fades to 0.66x, because some businesses simply never issue a token.</p>' +
      '<p><b>Breadth.</b> +3% per doubling of chain count, capped at 1.15x — distribution a launch can sell into.</p>' +
      '<p><b>Conviction</b> is separate from price: size, growth, age window, breadth and how often the category ' +
      'actually launches, scored 0–100 for sorting and filtering.</p></div></div>';
  }

  /* ---------- detail drawer ---------- */
  function drawer() {
    if (!state.selected) return '';
    var r = null;
    DATA.rows.forEach(function (row) { if (row.slug === state.selected) r = row; });
    if (!r) return '';
    var m = r.model;
    var mult = function (v) { return v.toFixed(2) + 'x'; };
    var steps = r.farm_plan.map(function (s) {
      return '<li><div>' + esc(s.text) + '</div><div class="meta">' +
        '<span class="chip">Cost <b>' + esc(s.cost) + '</b></span>' +
        '<span class="chip">Time <b>' + esc(s.time) + '</b></span></div></li>';
    }).join('');
    return '<div class="scrim" data-close="1"></div><aside class="drawer" role="dialog" aria-label="' + esc(r.name) + ' detail">' +
      '<button class="close" data-close="1" aria-label="Close">✕</button>' +
      '<div class="eyebrow">Rank #' + r.rank + ' · ' + (r.on_watchlist ? 'Watchlist' : 'Early find') + ' · conviction ' + r.conviction + '/100</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="slugline">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + ' · records no token as of ' + esc(DATA.as_of) + '</div>' +
      '<div class="bigvalue"><div class="v">' + usd(r.implied_value_usd) + '</div>' +
      '<div class="band2">implied value if it launched today<br>band <b>' + usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) + '</b></div></div>' +
      '<h3>The arithmetic</h3><table class="waterfall">' +
      '<tr><td>TVL (snapshot)</td><td>' + usd(r.tvl_usd) + '</td></tr>' +
      '<tr><td>× category multiple (' + esc(r.category || 'global') + ', ' + m.comps_n + ' live comps)</td><td>' + mult(m.category_multiple) + '</td></tr>' +
      '<tr><td>× capture (fees, not the vault)</td><td>' + mult(m.capture) + '</td></tr>' +
      '<tr><td>× size</td><td>' + mult(m.size_multiplier) + '</td></tr>' +
      '<tr><td>× momentum (7d TVL ' + pct(r.change_7d) + ')</td><td>' + mult(m.momentum_multiplier) + '</td></tr>' +
      '<tr><td>× age (' + age(r.age_days) + ' recording no token)</td><td>' + mult(m.age_multiplier) + '</td></tr>' +
      '<tr><td>× breadth (' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + ')</td><td>' + mult(m.breadth_multiplier) + '</td></tr>' +
      '<tr class="total"><td>Implied value</td><td>' + usd(r.implied_value_usd) + '</td></tr></table>' +
      '<h3>Facts</h3><div class="facts">' +
      '<div><div class="k">TVL</div><div class="v">' + usd(r.tvl_usd) + '</div></div>' +
      '<div><div class="k">7-day TVL change</div><div class="v">' + pct(r.change_7d) + '</div></div>' +
      '<div><div class="k">Tracked since</div><div class="v">' + esc(r.listed_at || 'unrecorded') + '</div></div>' +
      '<div><div class="k">Age</div><div class="v">' + age(r.age_days) + '</div></div>' +
      '<div style="grid-column:1/-1"><div class="k">Chains</div><div class="v" style="font-size:14px">' +
      esc(r.chains.length ? r.chains.join(' · ') : 'unrecorded') + '</div></div></div>' +
      '<h3>Farm plan</h3><ol class="plan">' + steps + '</ol>' +
      '<div class="note"><b>Read this before farming:</b> ' + esc(r.name) + ' records no token in the snapshot. ' +
      'That is not proof none exists, and no launch or distribution is promised. The plan builds a genuine usage record ' +
      'at a size where a zero outcome is survivable.</div></aside>';
  }

  /* ---------- render + events ---------- */
  function render() {
    var view = state.tab === 'live' ? liveView() : state.tab === 'model' ? modelView() : boardView();
    app.innerHTML = header() + toolbar() + view +
      '<footer>Snapshot: ' + esc(DATA.source) + ' · ' + DATA.universe + ' protocols · model ' + esc(DATA.model_version) +
      ' · Implied values are this radar\'s estimates from that snapshot, not financial advice and not a prediction that any token will launch.</footer>' +
      drawer();
    app.setAttribute('aria-busy', 'false');
    var count = document.getElementById('count');
    if (count) count.textContent = visibleRows().length + ' of ' + DATA.board_size + ' rows';
    bind();
  }
  function bind() {
    app.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); render(); });
    });
    app.querySelectorAll('[data-seg]').forEach(function (b) {
      b.addEventListener('click', function () { state.segment = b.getAttribute('data-seg'); render(); });
    });
    app.querySelectorAll('[data-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' || key === 'name' || key === 'category' ? 1 : -1; }
        render();
      });
    });
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () {
      state.q = q.value;
      var pos = q.selectionStart;
      render();
      var again = document.getElementById('q');
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { state.selected = tr.getAttribute('data-slug'); render(); });
    });
    app.querySelectorAll('[data-close]').forEach(function (n) {
      n.addEventListener('click', function () { state.selected = null; render(); });
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.selected) { state.selected = null; render(); }
  });
  render();
})();
