'use strict';

const v7 = {supplements: null, verSummary: null, verCache: new Map(), verLoaded: new Map(), econTab: 'value', selectedPaired: null};
const v7Mean = 'equal_weight_mean';
const v7Filters = ['market', 'stratum', 'category', 'family'];

function v7Model(id) {
  return v7.supplements.table2.markets[0].rows.find(r => r.model_id === id)?.model || id;
}

function v7Market(id) {
  return id === v7Mean ? 'Six-market equal-weight mean' : marketLabel(marketInfo(id));
}

function v7PutTable(id, headers, rows, css = '', note = '') {
  $(id).innerHTML = table(headers, rows, css) + (note ? '<p class="source-note">' + escapeText(note) + '</p>' : '');
}

function v7Columns(id, headers, data, keys, note = '') {
  v7PutTable(id, headers, data.map(r => keys.map(k => escapeText(r[k]))), '', note);
}

function v7Rank(content, value, values) {
  return '<span class="' + performanceClass(value, values) + '">' + content + '</span>';
}

function v7Stars(s) {
  return s ? '<sup>' + escapeText(s) + '</sup>' : '';
}

function v7Interval(lower, upper, scale = 1, digits = 3) {
  return '[' + fixed(lower * scale, digits) + ', ' + fixed(upper * scale, digits) + ']';
}

async function initialiseV7() {
  [v7.supplements, v7.verSummary] = await Promise.all(['v7_supplements', 'verification_summary'].map(name => readJSON('data/revision/' + name + '.json')));
  const markets = [{id: v7Mean, name: v7Market(v7Mean)}, ...state.index.markets];
  for (const id of ['rev-market', 'excl-market']) setOptions($(id), markets);
  const summary = v7.verSummary;
  const categories = new Map(summary.flagged_claims.map(r => [r.category, r.category_label]));
  const options = {market: summary.by_market.map(r => [r.market, r.name]), stratum: summary.by_stratum.map(r => [r.stratum, r.stratum + ' · ' + r.label]), category: [...categories], family: summary.by_family.map(r => [r.id, r.label])};
  for (const key of v7Filters) {
    const select = $('ver-filter-' + key);
    setOptions(select, [['', 'All'], ...options[key]].map(([id, name]) => ({id, name})));
    select.onchange = v7RenderFlags;
  }
  document.querySelectorAll('[data-econ-tab]').forEach(button => {
    button.onclick = () => { v7.econTab = button.dataset.econTab; renderEconomicsView().catch(showError); };
  });
  document.querySelectorAll('[data-cl]').forEach(button => {
    button.onclick = () => { $('rev-cl-slider').value = button.dataset.cl; v7RenderValue(); };
  });
  $('rev-market').onchange = $('rev-cl-slider').oninput = v7RenderValue;
  $('paired-metric').onchange = v7RenderPaired;
  $('paired-matrix').onclick = event => {
    const button = event.target.closest('[data-pair]');
    if (button) v7SelectPair(Number(button.dataset.pair));
  };
  $('excl-market').onchange = v7RenderExclusions;
  $('chart-design-model').onchange = renderChartDesign;
  $('ver-tolerance').onchange = renderVerificationView;
  $('ver-clear-filters').onclick = () => {
    v7Filters.forEach(key => { $('ver-filter-' + key).value = ''; });
    v7RenderFlags();
  };
  $('ver-cross-table').onclick = event => {
    const button = event.target.closest('[data-stratum]');
    if (!button) return;
    $('ver-filter-market').value = button.dataset.market;
    $('ver-filter-stratum').value = button.dataset.stratum;
    v7RenderFlags();
  };
  for (const id of ['ver-april-cases', 'ver-flags-table']) {
    $(id).onclick = event => {
      const button = event.target.closest('[data-report-index]');
      if (!button) return;
      const r = (id === 'ver-april-cases' ? summary.april_cases : summary.flagged_claims)[Number(button.dataset.reportIndex)];
      const options = {role: 'decision_supervisor'};
      if (r.field) Object.assign(options, {scrollToField:r.field, metric:r.metric_key, start:r.public_start});
      openCase(r.market, r.target_date, options).catch(showError);
    };
  }
  if ($('event-locations-table')) renderV7EventLocations();
}

function renderV7Table2(marketName) {
  const block = v7.supplements?.table2.markets.find(m => m.name === marketName || m.id === marketName);
  if (!block) return false;
  const rows = v7PaperOrder.map(id => {
    const r = block.rows.find(row => row.model_id === id);
    const cells = [escapeText(r.model)];
    for (const key of ['roc_auc', 'ap', 'accuracy', 'precision', 'recall', 'f1', 'mcc']) {
      cells.push(v7Rank(fixed(r[key]), r[key], block.rows.map(m => m[key])) + v7Stars(r[key + '_stars']));
      if (r[key + '_ci']) cells.push(v7Interval(...r[key + '_ci']));
    }
    return [...cells, ...[r.tp, r.fp, r.fn, r.tn].map(integer)];
  });
  v7PutTable('benchmark-table', ['Model', 'ROC AUC', '95% CI', 'AP', '95% CI', 'Acc.', 'Prec.', 'Rec.', 'F1', 'MCC', 'TP', 'FP', 'FN', 'TN'], rows, 'performance-table', block.name + ' · ' + integer(block.n) + ' market-days · ' + integer(block.events) + ' events (' + fixed(100 * block.event_rate, 2) + '%). *, **, *** denote right-tailed significance at the 10%, 5%, and 1% levels. Bold blue marks the best value and regular blue marks the second-best value within each column.');
  return true;
}

function renderV7EventLocations() {
  const rows = v7.supplements.event_locations.markets.map(r => [escapeText(r.name), integer(r.n), integer(r.events), integer(r.tp), integer(r.fp), integer(r.fn), integer(r.tn), integer(r.post_fp), integer(r.pre_fp), integer(r.far_fp)]);
  v7PutTable('event-locations-table', ['Market', 'N', 'Events', 'TP', 'FP', 'FN', 'TN', 'Post FP', 'Pre FP', 'Far FP'], rows, '', 'Post FP: event in previous 5 sessions. Pre FP: event in next 5 sessions and none in previous 5. Far FP: neither.');
}

function renderChartDesign() {
  const data = v7.supplements.chart_design, model = $('chart-design-model').value;
  for (const group of ['reading', 'reasoning']) {
    const reading = group === 'reading';
    const ids = data.criteria.filter(r => r.id.startsWith(reading ? 'R' : 'Q')).map(r => r.id);
    const rows = data[group].filter(r => model === 'both' || r.model.toLowerCase().includes(model));
    const host = $('chart-' + group + '-table');
    const headers = reading ? ['Model', 'Format', 'Image'] : ['Model', 'Format'];
    host.innerHTML = table([...headers, ...ids], rows.map(r => [escapeText(r.model), escapeText(r.format), ...(reading ? [escapeText(r.image)] : []), ...ids.map(id => escapeText(r[id]))]));
    host.querySelectorAll('tbody tr').forEach(tr => {
      Array.from(tr.cells).slice(headers.length).forEach(td => {
        const [a, b] = td.textContent.split('/').map(Number);
        td.classList.add(a / b > 0.8 ? 'assess-green' : a / b >= 0.6 ? 'assess-yellow' : 'assess-red');
      });
    });
  }
  v7Columns('chart-questions-table', ['ID', 'Question', 'Format-specific content'], data.criteria, ['id','question','content']);
}

function v7Loss(market, method, cl) {
  const counts = v7.supplements.economic_value.market_counts;
  const blocks = market === v7Mean ? Object.values(counts) : [counts[market]];
  const result = {model: 0, ref: 0, perfect: 0, value: 0};
  for (const {n, events, models} of blocks) {
    const {tp, fp, fn} = models[method], p = events / n;
    const model = (cl * (tp + fp) + fn) / n, ref = Math.min(cl, p), perfect = p * cl;
    result.model += model / blocks.length;
    result.ref += ref / blocks.length;
    result.perfect += perfect / blocks.length;
    result.value += (ref - model) / (ref - perfect) / blocks.length;
  }
  return result;
}

function v7Text(x, y, label, anchor = 'start') {
  return '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + escapeText(label) + '</text>';
}

function v7Line(x1, y1, x2, y2, color, dash = '', width = 1) {
  return '<line x1="' + x1 + '" x2="' + x2 + '" y1="' + y1 + '" y2="' + y2 + '" stroke="' + color + '" stroke-width="' + width + '" stroke-dasharray="' + (dash || 'none') + '"/>';
}

function v7Svg(width, height, label, body) {
  return '<svg class="chart-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeText(label) + '">' + body + '</svg>';
}

function v7CostChart(market, cl) {
  const host = $('rev-costloss-chart'), width = Math.max(240, host.clientWidth || 600);
  const leftEdge = 45, rightEdge = width - 18, plotWidth = rightEdge - leftEdge;
  const loss = ratio => v7Loss(market, 'supervisor', ratio);
  const counts = Object.values(v7.supplements.economic_value.market_counts);
  const ratios = [...new Set([...Array.from({length: 99}, (_, i) => (i + 1) / 100), ...counts.map(m => m.events / m.n)])].sort((a,b) => a-b);
  const points = ratios.map(c => ({c, ...loss(c)}));
  const top = Math.ceil(100 * Math.max(...points.flatMap(p => [p.ref, p.model]))) / 100;
  const x = c => leftEdge + (c - .01) / .98 * plotWidth, y = v => 205 - 177 * v / top;
  let body = '';
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    const positiveA = a.model < a.ref, positiveB = b.model < b.ref;
    if (!positiveA && !positiveB) continue;
    let left = a.c, right = b.c;
    if (positiveA !== positiveB) {
      let lo = left, hi = right;
      for (let j = 0; j < 35; j++) {
        const mid = (lo + hi) / 2;
        const point = loss(mid);
        if ((point.model < point.ref) === positiveA) lo = mid; else hi = mid;
      }
      if (positiveA) right = hi; else left = hi;
    }
    body += '<rect fill="#E8EDFB" x="' + x(left) + '" y="28" width="' + (x(right)-x(left)) + '" height="177"/>';
  }
  for (let i = 0; i <= 4; i++) {
    const tick = i * top / 4;
    body += v7Line(leftEdge,y(tick),rightEdge,y(tick),'#ccc','2 3') + v7Text(leftEdge-6,y(tick)+3,fixed(tick,3),'end');
  }
  const ticks = width < 440 ? [.01,.25,.50,.75,.99] : [.01,.1,.3,.5,.7,.9,.99];
  for (const tick of ticks) body += v7Text(x(tick),226,fixed(tick,2),'middle');
  body += v7Text((leftEdge+rightEdge)/2,247,'Cost / loss ratio','middle') + v7Text(3,16,'Mean loss (units of L)');
  const curves = [['model','#4169E1',''],['ref','#111',''],['perfect','#6B7887','5 3']];
  curves.forEach(([key,color,dash]) => {
    body += '<polyline fill="none" stroke="' + color + '" stroke-width="2" stroke-dasharray="' + (dash || 'none') + '" points="' + points.map(p => x(p.c) + ',' + y(p[key])).join(' ') + '"/>';
  });
  body += v7Line(x(cl),28,x(cl),205,'#111','2 3') + '<circle cx="' + x(cl) + '" cy="' + y(loss(cl).model) + '" r="4" fill="#4169E1"/>';
  host.innerHTML = v7Svg(width,258,'Mean loss by cost / loss ratio',body);
  host.onpointermove = event => {
    const svg = host.firstElementChild, pt = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const c = Math.max(.01, Math.min(.99, Math.round(100 * (.01 + (pt.x-leftEdge)/plotWidth*.98)) / 100)), p = loss(c);
    showTooltip('<strong>C/L ' + fixed(c,2) + '</strong>' + table(['Measure','Estimate'], [['Supervisor loss',fixed(p.model,6)],['Best constant loss',fixed(p.ref,6)],['Perfect loss',fixed(p.perfect,6)],['Relative value',fixed(100*p.value,2)+'%']]),event);
  };
  host.onpointerleave = hideTooltip;
}

function v7Forest(market, cl, rows, intervals) {
  const host = $('rev-forest-chart'), width = Math.max(240, host.clientWidth || 600);
  const left = Math.min(154, Math.max(107, width * .31)), right = width - 58;
  const values = rows.flatMap(r => intervals ? [r.lower,r.upper] : [r.live]).map(v => 100*v);
  const low = Math.min(0,...values), high = Math.max(0,...values);
  const x = v => left + (right-left) * (v-low)/(high-low || 1);
  let body = v7Line(x(0),11,x(0),275,'#111');
  rows.forEach((r,i) => {
    const y = 22 + 29*i, v = 100*(intervals ? r.estimate : r.live);
    const color = r.method === 'supervisor' ? '#4169E1' : '#555F6B';
    const name = v7Model(r.method);
    const tip = name + ' · ' + fixed(v,2) + '%' + (intervals ? ' · 95% CI ' + v7Interval(r.lower,r.upper,100,2) : '');
    body += '<g tabindex="0" data-tip="' + escapeText(tip) + '"><title>' + escapeText(tip) + '</title><rect x="0" y="' + (y-12) + '" width="' + width + '" height="27" fill="transparent"/>' + v7Text(3,y+4,name);
    if (intervals) {
      body += v7Line(x(100*r.lower),y,x(100*r.upper),y,color,'',2);
      for (const bound of [r.lower,r.upper]) body += v7Line(x(100*bound),y-4,x(100*bound),y+4,color);
      body += '<circle cx="' + x(v) + '" cy="' + y + '" r="4" fill="' + color + '"/>';
    } else body += v7Line(x(0),y,x(v),y,color,'',8);
    body += v7Text(width-3,y+4,fixed(v,2),'end') + '</g>';
  });
  const ticks = [0];
  for (const edge of [low, high]) if (Math.abs(x(edge)-x(0)) > 36) ticks.push(edge);
  for (const tick of ticks) body += v7Text(x(tick),288,fixed(tick,1),'middle');
  body += v7Text((left+right)/2,312,'Relative economic value (%)','middle');
  host.innerHTML = v7Svg(width,320,'Relative economic value by model',body);
  host.onpointermove = event => {
    const item = event.target.closest('[data-tip]');
    if (item) showTooltip(escapeText(item.dataset.tip),event); else hideTooltip();
  };
  host.onpointerleave = hideTooltip;
  $('rev-forest-scope').textContent = v7Market(market) + ' · C/L ' + fixed(cl,2) + (intervals ? ' · 95% stationary bootstrap intervals' : ' · Point estimates');
}

function v7RenderValue() {
  const market = $('rev-market').value, cl = Number($('rev-cl-slider').value);
  const data = v7.supplements.economic_value;
  const rows = v7PaperOrder.filter(id => id !== 'supervisor');
  const values = ['supervisor', ...rows].map(method => ({...data.table8.find(r => r.method === method && r.measure === 'value'), live: v7Loss(market,method,cl).value}));
  const delta = method => data.table8.find(r => r.method === method && r.measure === 'supervisor_minus_comparator');
  const percent = v => fixed(100*v,2) + '%';
  const supervisor = values[0], gjr = values.find(r => r.method === 'gjr_garch'), gap = delta(gjr.method);
  $('rev-cl-value').value = fixed(cl,2);
  document.querySelectorAll('[data-cl]').forEach(button => {
    const active = Number(button.dataset.cl) === cl;
    button.classList.toggle('is-active',active);
    button.setAttribute('aria-pressed',String(active));
  });
  const ranges = data.positive_value_ranges;
  $('rev-stats').innerHTML = stat('Six-market mean Supervisor REV at C/L 0.10',percent(supervisor.estimate),'95% CI ' + v7Interval(supervisor.lower,supervisor.upper,100,2) + '%')
    + stat('GJR-GARCH at C/L 0.10',percent(gjr.estimate),'Six-market equal-weight mean')
    + stat('Six-market mean Supervisor minus GJR-GARCH at C/L 0.10','+' + fixed(100*gap.estimate,2) + ' pp','95% CI ' + v7Interval(gap.lower,gap.upper,100,2) + ' pp')
    + stat('Six-market positive overlap',ranges.six_market_overlap.map(v => fixed(v, 4)).join('–'),'Cost / loss ratio');
  $('rev-costloss-scope').textContent = v7Market(market) + ' · Shading marks lower mean loss for the Supervisor than for the best constant action.';
  v7CostChart(market,cl);
  v7Forest(market,cl,values,market === v7Mean && Math.abs(cl-.10)<1e-6);
  v7PutTable('rev-table8',['Model','Six-market V (%) at 0.10 [95% CI]','Supervisor − model (pp) [95% CI]','Selected V (%): ' + v7Market(market) + ' at ' + fixed(cl,2)],values.map(r => {
    const d = delta(r.method);
    return [escapeText(v7Model(r.method)),v7Rank(fixed(100*r.estimate,2),100*r.estimate,values.map(v => 100*v.estimate)) + ' ' + v7Interval(r.lower,r.upper,100,2),r.method === 'supervisor' ? '—' : fixed(100*d.estimate,2) + ' ' + v7Interval(d.lower,d.upper,100,2),v7Rank(fixed(100*r.live,2),100*r.live,values.map(v => 100*v.live))];
  }),'performance-table');
  const range = ([a,b]) => '(' + fixed(a,6) + ', ' + fixed(b,6) + ')';
  const marketRows = Object.keys(data.market_counts).map(id => [escapeText(v7Market(id)),...data.cl_sensitivity.ratios.map(c => percent(v7Loss(id,'supervisor',c).value)),range(ranges.by_market[id])]);
  marketRows.push(['Six-market mean / overlap',...data.cl_sensitivity.ratios.map(c => percent(v7Loss(v7Mean,'supervisor',c).value)),range(ranges.six_market_overlap)]);
  v7PutTable('rev-market-table',['Market','V at 0.05','V at 0.10','V at 0.20','Positive C/L range'],marketRows);
}

const v7PaperOrder = ['quantitative_expert','chart_expert','news_expert','supervisor','lstm_ind','lstm_news','logistic_ind','logistic_news','gjr_garch'];

function v7SelectPair(index) {
  const metric = $('paired-metric').value, r = v7.supplements.paired_matrix.cells[metric][index];
  v7.selectedPaired = {market: r.market, comparator: r.comparator};
  $('paired-matrix').querySelectorAll('[data-pair]').forEach(b => b.setAttribute('aria-pressed',String(Number(b.dataset.pair) === index)));
  $('paired-detail').innerHTML = '<strong>' + escapeText(v7Market(r.market) + ' · Supervisor − ' + v7Model(r.comparator)) + '</strong><span>' + (metric === 'ap' ? 'AP' : 'ROC AUC') + ' difference ' + fixed(r.difference) + v7Stars(r.stars) + ' · 95% CI ' + v7Interval(r.lower,r.upper) + '</span>';
}

function v7RenderPaired() {
  const data = v7.supplements.paired_matrix, cells = data.cells[$('paired-metric').value];
  const max = Math.max(...cells.map(r => Math.abs(r.difference)));
  v7PutTable('paired-matrix',['Market',...data.comparators.map(v7Model)],data.markets.map(m => [escapeText(v7Market(m)),...data.comparators.map(c => {
    const index = cells.findIndex(r => r.market === m && r.comparator === c), r = cells[index];
    return '<button type="button" data-pair="' + index + '">' + fixed(r.difference) + v7Stars(r.stars) + '<br><small>' + v7Interval(r.lower,r.upper) + '</small></button>';
  })]));
  $('paired-matrix').querySelectorAll('[data-pair]').forEach(button => {
    const r = cells[Number(button.dataset.pair)];
    button.parentElement.classList.add('paired-' + (r.difference < 0 ? 'neg-' : 'pos-') + Math.max(1,Math.ceil(3*Math.abs(r.difference)/max)));
    if (r.stars) button.parentElement.classList.add('paired-sig');
  });
  v7SelectPair(Math.max(0,cells.findIndex(r => r.market === v7.selectedPaired?.market && r.comparator === v7.selectedPaired?.comparator)));
  const s = data.summary;
  $('paired-summary-note').textContent = s.roc_auc_sig5_gains + '/' + s.total_comparisons + ' ROC-AUC gains and ' + s.ap_sig5_gains + '/' + s.total_comparisons + ' AP gains in right-tailed tests at 5%. Significant losses: ' + s.sig5_losses + '.';
}

function v7RenderExclusions() {
  const data = v7.supplements.event_exclusions, market = $('excl-market').value;
  const records = market === v7Mean ? data.equal_weight : data.by_market[market];
  const keys = ['Full','2025-04','2026-03'], labels = ['Full','Exclude Apr 2025','Exclude Mar 2026'];
  v7PutTable('excl-samples-table',['Market',...labels.flatMap(l => [l + ' N',l + ' events'])],data.samples.map(r => [escapeText(r.name),integer(r.full_n),integer(r.full_events),integer(r.excl_apr_n),integer(r.excl_apr_events),integer(r.excl_mar_n),integer(r.excl_mar_events)]));
  const order = ['supervisor', ...v7PaperOrder.filter(id => id !== 'supervisor')];
  v7PutTable('excl-metrics-table',['Model',...labels.flatMap(l => [l + ' ROC AUC',l + ' AP'])],order.map(id => [escapeText(v7Model(id)),...keys.flatMap(k => {
    const group = records.filter(r => r.excluded_month === k), row = group.find(r => r.model === id);
    return ['roc_auc','ap'].map(m => v7Rank(fixed(row[m]),row[m],group.map(r => r[m])));
  })]),'performance-table');
}

function v7RenderOperations() {
  const ops = v7.supplements.operations_v7, s = v7.supplements.sample_and_coverage;
  const total = {...ops.totals, name: 'All markets', cost_per_day: ops.totals.cost_usd / ops.totals.n};
  const rows = [...ops.markets, total].map(r => ({
    ...r, n: integer(r.n), tokens_millions: fixed(r.tokens_millions,2), cost_usd: fixed(r.cost_usd,2), cost_per_day: fixed(r.cost_per_day,4),
    tech_med_s: fixed(r.tech_med_s,1), news_med_s: fixed(r.news_med_s,1), sup_med_s: fixed(r.sup_med_s,1), sup_p95_s: fixed(r.sup_p95_s,1)
  }));
  v7Columns('v7-ops-table',['Market','N','Tokens (m)','US$ total','US$/day','Tech med (s)','News med (s)','Sup med (s)','Sup 95th (s)'],rows,['name','n','tokens_millions','cost_usd','cost_per_day','tech_med_s','news_med_s','sup_med_s','sup_p95_s']);
  v7Columns('v7-sample-table',['Market','Input start','First target','Last target','N','Events','Rate (%)'],s.sample_table,['name','input_start','first_target','last_target','n','events','rate_percent']);
  v7Columns('v7-news-coverage-table',['Market','N','Candidates/day','Developments/day','Selected/day','Unique articles'],s.news_coverage,['name','n','candidates_per_day','developments_per_day','selected_per_day','unique'],integer(s.news_totals.appearances) + ' selected appearances across ' + integer(s.news_totals.unique) + ' unique articles.');
  v7Columns('v7-training-table',['Market','Last training cutoff','First test input','Sequences','Events'],s.training_samples,['name','last_training_cutoff','first_test_input','sequences','events']);
}

async function renderEconomicsView() {
  document.querySelectorAll('.econ-view').forEach(el => { el.hidden = el.id !== 'econ-' + v7.econTab; });
  document.querySelectorAll('[data-econ-tab]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.econTab === v7.econTab)));
  if (v7.econTab === 'value') v7RenderValue();
  if (v7.econTab === 'tests') {
    v7RenderPaired();
    renderRanking();
    const pairs = v7.supplements.paired_matrix, records = [...pairs.common_calendar,...pairs.specialist_l15];
    const labels = ['Common L=10','Common L=20','Specialist L=15'];
    v7PutTable('block-sensitivity-table',['Comparator',...labels.flatMap(l => [l + ' ROC AUC',l + ' AP'])],pairs.comparators.map(c => [escapeText(v7Model(c)),...[10,20,15].flatMap(l => ['roc_auc','ap'].map(metric => {
      const row = records.find(r => r.comparator === c && r.metric === metric && r.expected_block_length === l);
      return row ? fixed(row.difference) + ' ' + v7Interval(row.lower,row.upper) : '—';
    }))]),'','Difference = Supervisor − comparator. Brackets give 95% intervals. L is the expected block length in days.');
    v7RenderExclusions();
  }
  if (v7.econTab === 'policies' && typeof renderPolicyTab === 'function') await renderPolicyTab();
  if (v7.econTab === 'operations') {
    v7RenderOperations();
    if (typeof renderOperationsTab === 'function') await renderOperationsTab();
  }
}

function v7Inspect(index, label) {
  return '<button type="button" class="text-button" data-report-index="' + index + '">' + label + ' →</button>';
}

function v7RenderFlags() {
  const active = Object.fromEntries(v7Filters.map(k => [k,$('ver-filter-' + k).value]));
  const wider = $('ver-tolerance').value === 'wider';
  const claims = v7.verSummary.flagged_claims;
  const rows = [], reports = new Set();
  claims.forEach((r,i) => {
    if (wider && !r.relaxed_fail && !r.category.startsWith('post_cutoff')) return;
    if (v7Filters.some(k => active[k] && active[k] !== r[k])) return;
    reports.add(r.market + '/' + r.target_date);
    rows.push([escapeText(r.market_name),escapeText(r.target_date),escapeText(r.stratum),'<code>' + escapeText(r.field) + '</code>','<code>' + escapeText(r.metric_key) + '</code>',escapeText(r.family_label),escapeText(r.category_label),v7Inspect(i,'Inspect in report')]);
  });
  $('ver-flags-count').textContent = rows.length + ' flagged claims across ' + reports.size + ' reports';
  v7PutTable('ver-flags-table',['Market','Target date','Stratum','Report field','Bound variable','Family','Discrepancy type','Action'],rows);
  $('ver-cross-table').querySelectorAll('[data-stratum]').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.market === active.market && b.dataset.stratum === active.stratum)));
}

function v7VerificationFamilies(summary, mode) {
  const host = $('ver-family-chart'), width = Math.max(240, host.clientWidth || 560);
  const left = Math.min(145, Math.max(114, width * .32)), checkedX = width - 53, flagsX = width - 4;
  const flagKey = mode + '_flags', families = summary.by_family.filter(r => r.id !== 'observed_date');
  const max = Math.max(...families.map(r => r.claims));
  let body = v7Text(3,18,'Claim family') + v7Text(checkedX,18,'Checked','end') + v7Text(flagsX,18,'Flags','end');
  families.forEach((r,i) => {
    const y = 44 + 30*i;
    body += v7Text(3,y,r.label) + v7Line(left,y-4,left+(checkedX-42-left)*r.claims/max,y-4,'#4169E1','',10) + v7Text(checkedX,y,integer(r.claims),'end') + v7Text(flagsX,y,r[flagKey],'end');
  });
  host.innerHTML = v7Svg(width,245,'Checked numerical statements and flags by family',body);
  v7PutTable('ver-family-table',['Family','Numerical claims','Held','Flags'],summary.by_family.map(r => [escapeText(r.label),integer(r.claims),integer(r.held),integer(r[flagKey])]));
  const claims = summary.flagged_claims.filter(r => mode === 'strict' || r.relaxed_fail || r.category.startsWith('post_cutoff'));
  const numeric = claims.filter(r => r.category === 'numerical_mismatch'), approx = numeric.filter(r => r.approximate).length;
  const dates = claims.filter(r => r.category.startsWith('post_cutoff')).length;
  const intervals = claims.filter(r => ['return_interval_match','multiple_alternative_matches'].includes(r.category)).length;
  $('ver-category-summary').textContent = numeric.length + ' numerical discrepancies (' + approx + ' approximate, ' + (numeric.length-approx) + ' non-approximate), ' + intervals + ' return-interval mislabels, ' + dates + ' post-cutoff date conflicts, and ' + summary.totals.log_simple_confusion + ' log/simple return mix-ups.';
}

function renderVerificationView() {
  const s = v7.verSummary, t = s.totals, audit = s.audit, mode = $('ver-tolerance').value;
  const flag = mode + '_flags', report = mode + '_reports', rate = mode + '_rate';
  $('ver-stats').innerHTML = stat('Reports checked',integer(t.reports_with_claims) + ' / ' + integer(t.reports),'Each report includes a checked claim')
    + stat('Checked statements',integer(t.claims) + ' numeric',integer(t.iso_dates) + ' date mentions')
    + stat('Flagged reports',t[report] + ' (' + fixed(100*t[rate],2) + '%)',t[flag] + ' flags')
    + stat('Observed parser precision',(audit.replayed_flags - audit.parser_false_discoveries) + ' / ' + audit.replayed_flags + ' replayed',audit.parser_false_discoveries + ' false discoveries · ' + audit.controls_passed + ' controls');
  $('ver-tolerance-note').textContent = 'Tolerance = ' + s.tolerances[mode === 'strict' ? 'strict' : 'relaxed'] + '. ULP is one unit of the last printed place. Corpus-wide recall is unestimated.';
  for (const [id,label,rows] of [['market','Market',[...s.by_market,{...t,name:'All markets'}]],['stratum','Stratum',s.by_stratum]]) {
    v7PutTable('ver-table6-' + id,[label,'Reports','Numerical claims','Flags','Flagged reports (%)'],rows.map(r => [escapeText(r.name || r.stratum),integer(r.reports),integer(r.claims),r[flag],r[report] + ' (' + fixed(100*r[rate],2) + '%)']));
  }
  v7PutTable('ver-cross-table',['Market',...s.by_stratum.map(r => r.stratum)],s.by_market.map(m => [escapeText(m.name),...s.by_stratum.map(({stratum}) => {
    const c = s.cross[m.market][stratum];
    return '<button type="button" data-market="' + escapeText(m.market) + '" data-stratum="' + escapeText(stratum) + '" aria-label="' + escapeText(m.name + ', ' + stratum + ', ' + c[report] + ' flagged of ' + c.reports + ' reports') + '">' + c[report] + ' / ' + c.reports + '</button>';
  })]));
  $('ver-april-cases').innerHTML = s.april_cases.map((c,i) => '<article class="claim-check"><strong>' + escapeText(c.target_date + ' · ' + c.title) + '</strong><p>' + escapeText(c.summary) + '</p>' + v7Inspect(i,'Inspect report') + '</article>').join('');
  v7VerificationFamilies(s,mode);
  v7RenderFlags();
}

async function getVerificationMarket(marketId) {
  const market = v7.verSummary.by_market.find(r => r.market === marketId);
  if (!market) return null;
  if (!v7.verCache.has(marketId)) {
    const pending = readJSON('data/revision/verification/' + market.slug + '.json').then(data => {
      v7.verLoaded.set(marketId,data);
      return data;
    }).catch(error => { v7.verCache.delete(marketId); throw error; });
    v7.verCache.set(marketId,pending);
  }
  return v7.verCache.get(marketId);
}

function getDayVerification(marketId, targetDate) {
  const m = v7.verLoaded.get(marketId), day = m?.days[targetDate];
  if (!day) return null;
  const [stratum,[claims,held,strictFlags,widerFlags],packed] = day;
  const byField = new Map(), allSpans = [];
  for (const [f,start,len,s,d,fam,key,note] of packed) {
    const field = m.fields[f], status = m.statuses[s], display = m.displays[d];
    const span = {field,start,len,status,display,family:m.families[fam],metric:m.metrics[key],detail:m.details[note]};
    allSpans.push(span);
    if (!byField.has(field)) byField.set(field,{inline:[],wholeField:[],flags:0});
    const group = byField.get(field);
    group[display === 'whole_field' ? 'wholeField' : 'inline'].push(span);
    if (status.startsWith('flag_')) group.flags++;
  }
  return {stratum,counts:{claims,held,strictFlags,widerFlags},byField,allSpans};
}

function filterCasesByVerification(records, marketId, mode) {
  if (mode === 'all') return records;
  const days = v7.verLoaded.get(marketId)?.days;
  return records.filter(r => {
    const counts = days?.[r.target_date]?.[1];
    if (!counts) return false;
    const [,held,strict,wider] = counts;
    return {flagged_wider: wider > 0, flagged_strict: strict > 0, held: held > 0, clean: strict === 0 && held === 0}[mode];
  });
}

function renderCaseVerificationStrip(record, marketId, dayVer) {
  const host = $('case-ver-strip');
  if (!host) return;
  host.className = 'ver-strip';
  const day = dayVer?.byField ? dayVer : getDayVerification(marketId,record.target_date);
  const link = '<button type="button" class="text-button" data-open-ver>Report verification →</button>';
  if (state.caseRole !== 'decision_supervisor' || !day) {
    host.innerHTML = '<span>' + (state.caseRole !== 'decision_supervisor' ? 'Verification covers the Decision Supervisor report.' : 'No verification record for this date.') + '</span>' + link;
  } else {
    const {claims,held,strictFlags,widerFlags} = day.counts;
    const verified = day.allSpans.filter(s => s.status === 'pass').length;
    const jumps = day.allSpans.flatMap((s,i) => s.status.startsWith('flag_') ? ['<button type="button" class="text-button" data-jump-span="' + i + '">' + escapeText(s.field + ' · ' + s.metric) + ' →</button>'] : []);
    const counts = [claims + ' numeric checked',verified + ' within strict tolerance',held + ' held',strictFlags + ' strict flag' + (strictFlags === 1 ? '' : 's'),widerFlags + ' wider flag' + (widerFlags === 1 ? '' : 's')];
    host.innerHTML = '<div class="ver-counts">' + counts.map(c => '<span>' + c + '</span>').join(' ') + '</div><label class="ver-toggle"><input type="checkbox" id="case-highlight-toggle">Highlight verification</label><span class="ver-legend"><mark class="ver-mark ver-pass">Within tolerance</mark> · <mark class="ver-mark ver-held">Held</mark> · <mark class="ver-mark ver-flag-wider">Flagged</mark></span>' + jumps.join(' ') + link;
    const toggle = $('case-highlight-toggle');
    toggle.checked = state.highlightVerification;
    $('agent-output').classList.toggle('ver-highlights-off',!toggle.checked);
    toggle.onchange = () => {
      state.highlightVerification = toggle.checked;
      $('agent-output').classList.toggle('ver-highlights-off',!toggle.checked);
      $('agent-output').querySelectorAll('mark[data-ver-idx]').forEach(mark => { mark.tabIndex = toggle.checked ? 0 : -1; });
      hideTooltip();
    };
  }
  host.onclick = event => {
    if (event.target.closest('[data-open-ver]')) { showView('verification').catch(showError); return; }
    const jump = event.target.closest('[data-jump-span]');
    if (!jump) return;
    const index = Number(jump.dataset.jumpSpan), span = day.allSpans[index], output = $('agent-output');
    const target = output.querySelector('[data-ver-idx="' + index + '"]') || output.querySelector('[data-report-field="' + CSS.escape(span.field) + '"]');
    if (!target) return;
    for (let node = target; node && node !== output; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  };
}

const verificationStatusLabels = {pass:'Within strict tolerance', held_approx:'Held · approximation', held_rounded:'Held · rounded value', flag_strict:'Flagged · strict only', flag_wider:'Flagged · wider tolerance', flag_date_completion:'Flagged · date conflict', flag_date_outcome:'Flagged · date conflict'};

function showVerificationMarkTooltip(spanInfo, event) {
  if (!spanInfo) return;

  const family = v7.verSummary.by_family.find(f => f.id === spanInfo.family)?.label || spanInfo.family;
  const rows = [['Status',verificationStatusLabels[spanInfo.status]],['Claim family',family],['Bound variable',spanInfo.metric ?? spanInfo.metric_key],['Check note',spanInfo.detail]];
  const maskNote = spanInfo.display === 'inline_text' ? '' : '<small>Raw values masked as [...] per public data policy</small>';
  showTooltip(table(['Report check','Detail'],rows.map(r => r.map(escapeText))) + maskNote,event);
}
