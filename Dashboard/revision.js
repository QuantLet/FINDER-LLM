'use strict';

const revision = {summary: null, manifest: null, cache: new Map(), loaded: new Map(), eventDates: [], alertLoad: 0};
const modelColor = model => model === 'decision_supervisor' ? '#4169E1' : model === 'no_alert' ? '#111111' : '#555F6B';
const pct = value => number(value) === null ? 'Unavailable' : `${(Number(value) * 100).toFixed(1)}%`;
const policyLabel = key => ({saved: 'Original saved decisions', fixed_warmup_f1: 'Common fixed F1', expanding_past_f1: 'Common expanding F1', expanding_score_quantile_95: 'Common historical 95th percentile'}[key] || key);
const selectedComparisonModels = () => [...document.querySelectorAll('#comparison-models input:checked')].map(input => input.value);

function rankingMetrics(rows, model) {
  const valid = rows.filter(r => number(r.models?.[model]?.score) !== null && [0, 1].includes(number(r.label)));
  const n = valid.length, events = valid.reduce((sum, r) => sum + Number(r.label), 0);
  if (!events || events === n) return {n, events, event_rate: n ? events / n : null, roc_auc: null, ap: events ? 1 : null};
  const sorted = [...valid].sort((a, b) => a.models[model].score - b.models[model].score);
  let rankSum = 0, pos = 0;
  while (pos < n) {
    let end = pos + 1;
    while (end < n && sorted[end].models[model].score === sorted[pos].models[model].score) end++;
    rankSum += sorted.slice(pos, end).reduce((s, r) => s + Number(r.label), 0) * (pos + 1 + end) / 2;
    pos = end;
  }
  let positives = 0, seen = 0, ap = 0;
  pos = n;
  while (pos > 0) {
    let start = pos - 1;
    while (start > 0 && sorted[start - 1].models[model].score === sorted[pos - 1].models[model].score) start--;
    const added = sorted.slice(start, pos).reduce((s, r) => s + Number(r.label), 0);
    positives += added; seen += pos - start; ap += added / events * positives / seen; pos = start;
  }
  return {n, events, event_rate: events / n, roc_auc: (rankSum - events * (events + 1) / 2) / (events * (n - events)), ap};
}

function decisionCounts(rows, model) {
  const counts = {n: 0, tp: 0, fp: 0, fn: 0, tn: 0, max_streak: 0};
  let streak = 0;
  for (const row of rows) {
    const outcome = decisionOutcome(row.label, row.models?.[model]?.prediction);
    if (!outcome) { streak = 0; continue; }
    counts.n++; counts[outcome]++;
    streak = row.models[model].prediction === 1 ? streak + 1 : 0;
    counts.max_streak = Math.max(counts.max_streak, streak);
  }
  counts.precision = counts.tp + counts.fp ? counts.tp / (counts.tp + counts.fp) : null;
  counts.recall = counts.tp + counts.fn ? counts.tp / (counts.tp + counts.fn) : null;
  return counts;
}

async function revisionMarket(market) {
  if (!revision.cache.has(market)) revision.cache.set(market, readJSON(`data/revision/${marketInfo(market).file.split('/').at(-1)}`).then(data => { revision.loaded.set(market, data); return data; }).catch(error => { revision.cache.delete(market); throw error; }));
  return revision.cache.get(market);
}

function withPolicy(data, policy, models = Object.keys(comparisonNames)) {
  return data.records.filter(row => policy === 'saved' || models.every(model => row.policies?.[policy]?.[model])).map(row => ({...row, models: Object.fromEntries(models.map(model => [model, {...row.models[model], ...(policy === 'saved' ? {} : row.policies[policy][model])}]))}));
}

async function initialiseRevision() {
  [revision.summary, revision.manifest] = await Promise.all([readJSON('data/revision/summary.json'), readJSON('data/revision/manifest.json')]);
  Object.assign(comparisonNames, revision.summary.models);
  setOptions($('ranking-market'), [{id: 'equal_weight_mean', name: 'Six-market equal-weight mean'}, ...state.index.markets]);
  for (const id of ['alerts-market', 'policy-market', 'ops-market']) setOptions($(id), state.index.markets);
  setOptions($('ranking-comparator'), Object.entries(comparisonNames).filter(([id]) => id !== 'decision_supervisor').map(([id, name]) => ({id, name})));
  $('comparison-models').innerHTML = Object.entries(comparisonNames).map(([id, name]) => `<label><input type="checkbox" value="${escapeText(id)}" ${['decision_supervisor', 'lstm_ind', 'lstm_news', 'logistic_ind', 'logistic_news', 'gjr_garch'].includes(id) ? 'checked' : ''}>${escapeText(name)}</label>`).join('');
  $('revision-version').textContent = revision.summary.snapshot.label;
  $('revision-provenance').innerHTML = `<p>${escapeText(revision.summary.snapshot.status)}</p><p>Snapshot SHA-256 <code>${escapeText(revision.manifest.snapshot_sha256)}</code></p>`;
  ['ranking-market', 'ranking-metric', 'ranking-scenario', 'ranking-comparator'].forEach(id => $(id).addEventListener('change', renderRanking));
  $('comparison-policy').addEventListener('change', () => { state.comparisonFilter = null; renderComparison().catch(showError); });
  $('comparison-models').addEventListener('change', event => { if (!selectedComparisonModels().length) { event.target.checked = true; return; } state.comparisonFilter = null; renderComparison().catch(showError); });
  $('alerts-market').addEventListener('change', () => renderAlerts(true).catch(showError));
  $('event-filter').addEventListener('change', () => renderAlerts(true).catch(showError));
  $('event-date').addEventListener('change', () => renderAlerts().catch(showError));
  for (const [id, direction] of [['event-prev', -1], ['event-next', 1]]) $(id).addEventListener('click', () => { const dates = revision.eventDates; if (!dates.length) return; const i = dates.indexOf($('event-date').value); $('event-date').value = dates[(i + direction + dates.length) % dates.length]; renderAlerts().catch(showError); });
  $('alerts-policy').addEventListener('change', () => renderPolicyTab().catch(showError));
  $('loss-ratio').addEventListener('input', () => renderPolicyTab().catch(showError));
  $('event-records').addEventListener('click', event => { const button = event.target.closest('[data-event-case]'); if (button) openCase($('alerts-market').value, button.dataset.eventCase); });
  $('event-chart').addEventListener('click', event => { const point = event.target.closest('[data-event-case]'); if (point) openEventSummary(point.dataset.eventCase, event); });
  $('event-chart').addEventListener('keydown', event => { const point = event.target.closest('[data-event-case]'); if (point && ['Enter', ' '].includes(event.key)) { event.preventDefault(); openEventSummary(point.dataset.eventCase, event); } });
  $('ranking-market').value = $('comparison-market').value;
  $('policy-market').addEventListener('change', () => renderPolicyTab().catch(showError));
  $('ops-market').addEventListener('change', () => renderOperationsTab().catch(showError));
  $('event-panel').addEventListener('toggle', () => {
    if (!$('event-panel').open) return;
    renderAlerts().catch(showError);
    if (typeof renderV7EventLocations === 'function') renderV7EventLocations();
  });
}

function renderRanking() {
  const market = $('ranking-market').value, metric = $('ranking-metric').value, comparator = $('ranking-comparator').value;
  const scenarioControl = $('ranking-scenario');
  const selected = scenarioControl.value;
  const full = market === 'equal_weight_mean' ? [{id: 'full_l10', name: 'Full period · calendar block 10'}, {id: 'full_l20', name: 'Full period · calendar block 20'}] : [{id: 'market_full', name: 'Full period · market block 21'}];
  setOptions(scenarioControl, [...full, {id: 'exclude_2025_04', name: 'Exclude Apr 2025'}, {id: 'exclude_2026_03', name: 'Exclude Mar 2026'}]);
  if (Array.from(scenarioControl.options).some(option => option.value === selected)) scenarioControl.value = selected;
  const scenario = scenarioControl.value;
  const rows = revision.summary.intervals.filter(r => r.market === market && r.metric === metric && r.scenario === scenario);
  const sample = rows[0];
  const pair = revision.summary.paired.find(r => r.market === market && r.metric === metric && r.scenario === scenario && r.comparator === comparator);
  $('ranking-scope').textContent = sample ? `${market === 'equal_weight_mean' ? 'Each market has weight 1/6' : `${integer(sample.n)} trading days · ${integer(sample.events)} events`} · ${market === 'equal_weight_mean' ? 'Mean event prevalence' : 'Event prevalence'} ${pct(sample.event_rate)}` : 'No saved interval for this sample';
  const width = 760, left = 180, right = 160, height = rows.length * 42 + 50, x = v => left + v * (width - left - right);
  let svg = `<svg class="chart-svg interval-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${metricNames[metric]} and saved 95 percent intervals"><title>${metricNames[metric]} with 95% intervals</title>`;
  [0, .25, .5, .75, 1].forEach(v => { svg += `<line class="chart-grid" x1="${x(v)}" x2="${x(v)}" y1="8" y2="${height - 25}"></line><text x="${x(v)}" y="${height - 5}" text-anchor="middle">${v.toFixed(2)}</text>`; });
  if (metric === 'ap' && sample) svg += `<line x1="${x(sample.event_rate)}" x2="${x(sample.event_rate)}" y1="8" y2="${height - 25}" stroke="#B43C4B" stroke-dasharray="3 3"></line>`;
  rows.forEach((row, i) => { const y = 26 + i * 42, hasCI = number(row.ci_lower) !== null; svg += `<text x="0" y="${y + 4}">${escapeText(comparisonNames[row.model])}</text>`; if (hasCI) svg += `<line x1="${x(row.ci_lower)}" x2="${x(row.ci_upper)}" y1="${y}" y2="${y}" stroke="${modelColor(row.model)}" stroke-opacity=".4" stroke-width="5"></line>`; svg += `<circle cx="${x(row.estimate)}" cy="${y}" r="4" fill="${modelColor(row.model)}"><title>${escapeText(comparisonNames[row.model])}: ${fixed(row.estimate)}${hasCI ? ` [${fixed(row.ci_lower)}, ${fixed(row.ci_upper)}]` : '; marginal interval unavailable'}</title></circle><text x="${width - right + 12}" y="${y + 4}">${fixed(row.estimate)}${hasCI ? ` [${fixed(row.ci_lower)}, ${fixed(row.ci_upper)}]` : ' · no interval'}</text>`; });
  $('ranking-chart').innerHTML = svg + '</svg>' + (metric === 'ap' ? '<p class="hint">Red dashed reference: event prevalence.</p>' : '');
  $('ranking-difference').innerHTML = pair ? `<strong>Supervisor − ${escapeText(comparisonNames[comparator])}: ${fixed(pair.estimate)}</strong><span>95% interval [${fixed(pair.ci_lower)}, ${fixed(pair.ci_upper)}] · ${pair.ci_lower <= 0 && pair.ci_upper >= 0 ? 'Includes zero' : pair.ci_lower > 0 ? 'Above zero' : 'Below zero'} · ${pair.n_valid == null ? `${integer(pair.requested_draws)} requested draws` : `${integer(pair.n_valid)} valid draws`}</span>` : `<p>No saved paired interval for this comparator and sample.</p>`;
  $('ranking-table').innerHTML = table(['Model', metricNames[metric], '95% interval', 'Days', 'Events', 'Prevalence'], rows.map(r => [escapeText(comparisonNames[r.model]), fixed(r.estimate, 6), number(r.ci_lower) === null ? 'Unavailable' : `[${fixed(r.ci_lower, 6)}, ${fixed(r.ci_upper, 6)}]`, integer(r.n), integer(r.events), pct(r.event_rate)]));
}

async function prepareRevisionComparison(captured, market, loadId) {
  const data = await revisionMarket(market), models = selectedComparisonModels(), policy = $('comparison-policy').value;
  if (loadId !== state.loadId) return;
  state.comparisonModels = models.map(id => ({id, standardization: data.standardization[id]}));
  const lookup = new Map(withPolicy(data, policy, [...new Set([...models, 'decision_supervisor'])]).map(row => [row.target_date, row]));
  state.comparisonAll = captured.records.filter(row => lookup.has(row.target_date)).map(row => ({...row, models: lookup.get(row.target_date).models}));
  $('comparison-policy-note').textContent = policy === 'saved' ? 'Saved sequential F1 thresholds and alerts.' : `${policyLabel(policy)} · Same first 63 targets used for warm-up; only later targets are evaluated. Thresholds use prior information. ${policy === 'expanding_score_quantile_95' ? 'Realized alert rates can differ because scores change and ties occur.' : ''}`;
}

function renderComparisonSample() {
  const rows = state.comparisonRows;
  $('comparison-sample').innerHTML = table(['Model', 'Days', 'Events', 'Event rate', 'ROC AUC', 'AP'], state.comparisonModels.map(model => { const r = rankingMetrics(rows, model.id); return [escapeText(comparisonNames[model.id]), integer(r.n), integer(r.events), pct(r.event_rate), fixed(r.roc_auc), fixed(r.ap)]; }));
}

async function renderAlerts(reset = false) {
  const version = ++revision.alertLoad, market = $('alerts-market').value;
  if (!revision.loaded.has(market)) {
    revision.eventDates = [];
    $('event-date').replaceChildren();
    $('event-date').disabled = $('event-prev').disabled = $('event-next').disabled = true;
    for (const id of ['event-stats', 'event-chart', 'event-scope', 'event-records']) $(id).replaceChildren();
    $('event-heading').textContent = 'Loading event records…';
  }
  const data = await revisionMarket(market);
  if (version === revision.alertLoad) renderEventView(data, reset);
}

async function renderPolicyTab() {
  const market = $('policy-market').value, data = await revisionMarket(market);
  if ($('policy-market').value === market) renderPolicyView(data);
}

async function renderOperationsTab() {
  const market = $('ops-market').value, data = await revisionMarket(market);
  if ($('ops-market').value === market) renderResourceView(data);
}

function renderEventView(data, reset) {
  const rows = data.records, kind = $('event-filter').value;
  const eventIndices = rows.flatMap((r, i) => r.label === 1 ? [i] : []);
  const matches = rows.filter((row, i) => {
    const outcome = decisionOutcome(row.label, row.models.decision_supervisor.prediction);
    if (kind === 'events') return row.label === 1;
    if (!kind.startsWith('fp_')) return outcome === kind;
    if (outcome !== 'fp') return false;
    if (rows.slice(Math.max(0, i - 5), i).some(r => r.label === 1)) return kind === 'fp_post';
    return kind === (rows.slice(i + 1, i + 6).some(r => r.label === 1) ? 'fp_pre' : 'fp_far');
  });
  const previous = $('event-date').value;
  revision.eventDates = matches.map(r => r.target_date);
  setOptions($('event-date'), matches.map(r => ({id: r.target_date, name: dateText(r.target_date)})));
  if (!reset && revision.eventDates.includes(previous)) $('event-date').value = previous;
  $('event-date').disabled = $('event-prev').disabled = $('event-next').disabled = !matches.length;
  const counts = decisionCounts(rows, 'decision_supervisor');
  $('event-stats').innerHTML = stat('Observed events', integer(eventIndices.length), `${rows.length} trading days`) + stat('Detected / missed', `${counts.tp} / ${counts.fn}`, 'Original saved Supervisor decisions') + stat('False alerts', integer(counts.fp), `${integer(counts.tn)} true negatives`) + stat('Matching dates', integer(matches.length), $('event-filter').selectedOptions[0].textContent);
  if (!matches.length) { $('event-heading').textContent = 'No matching dates'; $('event-scope').textContent = ''; $('event-chart').innerHTML = '<p class="empty">No dates match this filter.</p>'; $('event-records').innerHTML = ''; return; }
  const selected = $('event-date').value, index = rows.findIndex(r => r.target_date === selected), nearby = rows.slice(Math.max(0, index - 5), index + 6);
  $('event-heading').textContent = `${marketLabel(marketInfo(data.market))} · ${dateText(selected)}`;
  $('event-scope').textContent = `${dateText(nearby[0].target_date)} – ${dateText(nearby.at(-1).target_date)} · Up to five assessment dates on each side`;
  const width = Math.max(240, $('event-chart').clientWidth), height = 250, left = 42, right = 12, top = 22, bottom = 55;
  const {xs} = tradingDayAxis(nearby, width, left, right), x = i => xs[i], y = value => top + (1 - value) * (height - top - bottom);
  const tickCount = Math.min(nearby.length, Math.max(2, Math.floor((width - left - right) / 55)));
  const ticks = new Set(Array.from({length: tickCount}, (_, i) => Math.round(i * (nearby.length - 1) / Math.max(1, tickCount - 1))));
  let svg = `<svg class="chart-svg event-svg" viewBox="0 0 ${width} ${height}" role="group" aria-label="Event neighborhood. Focus a date and press Enter for its report summary.">`;
  [0, .5, 1].forEach(v => { svg += `<line class="chart-grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"></line><text x="${left - 10}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(1)}</text>`; });
  svg += `<path d="${nearby.map((r, i) => `${i ? 'L' : 'M'}${x(i)},${y(r.models.decision_supervisor.score)}`).join(' ')}" stroke="#4169E1" stroke-width="2" fill="none"></path><path d="${nearby.map((r, i) => `${i ? 'H' + x(i) + 'V' : 'M' + x(i) + ','}${y(r.models.decision_supervisor.threshold)}`).join(' ')}" class="chart-threshold"></path>`;
  if (nearby.length === 1) {
    const thresholdY = y(nearby[0].models.decision_supervisor.threshold);
    svg += `<line class="chart-threshold" x1="${x(0)-12}" x2="${x(0)+12}" y1="${thresholdY}" y2="${thresholdY}"></line>`;
  }
  nearby.forEach((r, i) => { const value = r.models.decision_supervisor, outcome = decisionOutcome(r.label, value.prediction), label = `${dateText(r.target_date)}, ${outcome.toUpperCase()}, score ${fixed(value.score)}, threshold ${fixed(value.threshold)}`; if (r.target_date === selected) svg += `<line x1="${x(i)}" x2="${x(i)}" y1="${top}" y2="${height - bottom}" stroke="#111" stroke-dasharray="2 3"></line>`; svg += `<g tabindex="0" role="button" data-event-case="${escapeText(r.target_date)}" aria-label="${escapeText(label)}"><title>${escapeText(label)}</title><circle cx="${x(i)}" cy="${y(value.score)}" r="14" fill="transparent"></circle>${outcomeMarker(outcome, x(i), y(value.score), 5)}${ticks.has(i) ? `<text x="${x(i)}" y="${height - 29}" text-anchor="${nearby.length === 1 ? 'middle' : i === 0 ? 'start' : i === nearby.length - 1 ? 'end' : 'middle'}">${escapeText(r.target_date.slice(5))}</text>` : ''}</g>`; });
  $('event-chart').innerHTML = svg + '</svg>';
  $('event-records').innerHTML = table(['Target date', 'Risk score', 'Threshold', 'Outcome', 'Report'], nearby.map(r => [escapeText(dateText(r.target_date)), fixed(r.models.decision_supervisor.score, 4), fixed(r.models.decision_supervisor.threshold, 4), decisionOutcome(r.label, r.models.decision_supervisor.prediction).toUpperCase(), `<button class="market-link" data-event-case="${escapeText(r.target_date)}">Open report</button>`]));
}

async function openEventSummary(date, event) {
  const market = $('alerts-market').value, data = await loadMarket(market);
  if ($('alerts-market').value !== market || state.view !== 'overview' || !$('event-panel').open) return;
  showDayPopover(data.records.find(r => r.target_date === date), market, 'decision_supervisor', event);
}

function renderPolicyView(data) {
  const policy = $('alerts-policy').value, rows = withPolicy(data, policy), ratio = Number($('loss-ratio').value);
  $('loss-ratio-value').textContent = ratio;
  const models = Object.keys(comparisonNames), results = models.map(model => ({model, ...decisionCounts(rows, model)}));
  $('alerts-policy-scope').textContent = `${policyLabel(policy)} · ${rows.length} dates after the common 63-target warm-up · ${dateText(rows[0]?.target_date)} – ${dateText(rows.at(-1)?.target_date)}. ${policy === 'expanding_score_quantile_95' ? 'The historical upper-tail target is 5%; realized alert frequencies can differ.' : 'All thresholds use earlier resolved targets.'}`;
  const width = 760, left = 180, right = 80, height = models.length * 48 + 35, max = Math.max(10, ...results.map(r => Math.max(r.fp, r.fn) / r.n * 100)) * 1.15, x = v => left + v / max * (width - left - right);
  let svg = `<svg class="chart-svg interval-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="False alerts and missed events per 100 evaluated days">`;
  [0, max / 2, max].forEach(v => { svg += `<line class="chart-grid" x1="${x(v)}" x2="${x(v)}" y1="5" y2="${height - 25}"></line><text x="${x(v)}" y="${height - 5}" text-anchor="middle">${v.toFixed(1)}</text>`; });
  results.forEach((r, i) => { const y = 16 + i * 48; svg += `<text x="0" y="${y + 9}">${escapeText(comparisonNames[r.model])}</text>`; [['fp', '#AD7625'], ['fn', '#B43C4B']].forEach(([key, color], j) => { const v = r[key] / r.n * 100; svg += `<rect x="${left}" y="${y + j * 14}" width="${x(v) - left}" height="10" fill="${color}"><title>${key.toUpperCase()}: ${v.toFixed(2)} per 100 days</title></rect><text x="${x(v) + 5}" y="${y + j * 14 + 9}">${v.toFixed(1)}</text>`; }); });
  $('burden-chart').innerHTML = '<p class="legend">Ochre bars: false alerts · Red bars: missed events</p>' + svg + '</svg>';
  $('burden-table').innerHTML = table(['Model', 'Alerts / 100 days', 'False alerts / 100', 'Misses / 100', 'Precision', 'Recall', 'Longest alert run'], results.map(r => [escapeText(comparisonNames[r.model]), fixed((r.tp + r.fp) / r.n * 100, 1), fixed(r.fp / r.n * 100, 1), fixed(r.fn / r.n * 100, 1), pct(r.precision), pct(r.recall), `${r.max_streak} days`]));
  const eventCount = rows.filter(r => r.label === 1).length;
  const scenarios = [...results, {model: 'no_alert', n: rows.length, fp: 0, fn: eventCount}];
  const maxLoss = Math.max(1, ...scenarios.map(r => (r.fp + 50 * r.fn) / r.n * 100)), y = v => 15 + (1 - v / maxLoss) * 215, sx = v => 55 + (v - 1) / 49 * 650;
  let loss = '<svg class="chart-svg loss-svg" viewBox="0 0 760 280" role="img" aria-label="Scenario loss as the miss to false-alert cost ratio changes">';
  [0, maxLoss / 2, maxLoss].forEach(v => { loss += `<line class="chart-grid" x1="55" x2="705" y1="${y(v)}" y2="${y(v)}"></line><text x="48" y="${y(v) + 4}" text-anchor="end">${v.toFixed(0)}</text>`; });
  [1, 10, 20, 30, 40, 50].forEach(v => { loss += `<text x="${sx(v)}" y="250" text-anchor="middle">${v}</text>`; });
  scenarios.forEach(r => { loss += `<path d="M${sx(1)},${y((r.fp + r.fn) / r.n * 100)}L${sx(50)},${y((r.fp + 50 * r.fn) / r.n * 100)}" stroke="${modelColor(r.model)}" stroke-width="2" ${r.model === 'no_alert' || r.model === 'lstm_news' ? 'stroke-dasharray="4 3"' : ''} fill="none"><title>${escapeText(comparisonNames[r.model] || 'No alerts')}</title></path>`; });
  loss += `<line x1="${sx(ratio)}" x2="${sx(ratio)}" y1="10" y2="230" stroke="#111" stroke-dasharray="2 3"></line><text x="380" y="273" text-anchor="middle">Miss cost / false-alert cost</text></svg>`;
  $('loss-chart').innerHTML = loss;
  $('loss-table').innerHTML = table(['Model / policy', `Scenario loss · cost ratio ${ratio}`, 'TP', 'FP', 'FN', 'TN'], scenarios.map(r => [`<span class="loss-${escapeText(r.model)}">${escapeText(comparisonNames[r.model] || 'No alerts')}</span>`, fixed((r.fp + ratio * r.fn) / r.n * 100, 2), r.tp ?? 0, r.fp, r.fn, r.tn ?? rows.length - eventCount]));
}

function renderResourceView(data) {
  const summary = revision.summary.operation_summary.find(r => r.market === data.market);
  $('resource-stats').innerHTML = stat('Median cost / day', `$${fixed(summary.median_cost_usd, 3)}`, 'Estimated USD from recorded usage') + stat('95th percentile cost', `$${fixed(summary.p95_cost_usd, 3)}`, `${summary.n} market-days`) + stat('Median recorded span', `${fixed(summary.median_reconstructed_seconds, 1)} s`, 'Retrospective component spans') + stat('95th percentile span', `${fixed(summary.p95_reconstructed_seconds, 1)} s`, 'Historical live completion unobserved');
  const bins = [[0, 60], [60, 120], [120, 180], [180, 300], [300, 600], [600, Infinity]], durations = Object.values(data.audit).map(r => r.operation?.reconstructed_component_span_seconds).filter(v => number(v) !== null);
  const counts = bins.map(([low, high]) => durations.filter(v => v >= low && v < high).length), max = Math.max(1, ...counts);
  $('resource-chart').innerHTML = `<svg class="chart-svg" viewBox="0 0 700 225" role="img" aria-label="Distribution of recorded execution spans">${bins.map(([low, high], i) => `<text x="0" y="${24 + i * 33}">${high === Infinity ? '600+' : `${low}–${high}`} s</text><rect x="120" y="${9 + i * 33}" width="${counts[i] / max * 480}" height="22" fill="#4169E1" opacity=".7"></rect><text x="${130 + counts[i] / max * 480}" y="${24 + i * 33}">${counts[i]}</text>`).join('')}</svg>`;
  $('resource-table').innerHTML = table(['Recorded measure', 'Value'], [['Total tokens', integer(summary.total_tokens)], ['Received requests', integer(summary.received_requests)], ['Estimated total USD', `$${fixed(summary.recorded_cost_usd, 2)}`], ['Failed requests with unknown usage', integer(summary.failed_requests_unknown_usage)], ['Span observations', integer(durations.length)]]);
  $('generation-table').innerHTML = table(['Stage', 'Requested model', 'Response snapshot', 'Reasoning effort', 'Max output tokens'], revision.summary.generation.map(r => [escapeText(r.stage), escapeText(r.requested_model), escapeText(r.response_model), escapeText(r.reasoning_effort), integer(r.max_output_tokens)]));
}

function timingMarkup(audit, date) {
  const info = audit?.information;
  if (!info) return '<p>Timing metadata unavailable.</p>';
  return `<div class="timing-strip"><div><span>Previous trading session</span><strong>${escapeText(dateText(info.information_cutoff))}</strong></div><div><span>Previous close (UTC)</span><strong>${escapeText(info.information_cutoff_utc)}</strong></div><div><span>Assessment target</span><strong>${escapeText(dateText(date))}</strong></div></div><p class="source-note">Historical live completion time is unobserved. The information boundary does not establish when an actionable report was available.</p>`;
}

function appendPopoverTiming(record, market) {
  const audit = revision.loaded.get(market)?.audit?.[record.target_date];
  if (audit?.information) $('day-popover-values').insertAdjacentHTML('beforeend', `<div class="popover-timing"><span>Previous close (UTC)</span><strong>${escapeText(audit.information.information_cutoff_utc)}</strong><small>Historical live completion: unobserved</small></div>`);
}

async function appendCaseAudit(record, market) {
  const data = await revisionMarket(market);
  if (state.caseMarket !== market || state.caseDate !== record.target_date) return;
  document.querySelector('#case-audit')?.remove();
  const audit = data.audit[record.target_date], news = audit?.news;
  const snapshot = revision.summary.snapshot;
  const section = document.createElement('details'); section.id = 'case-audit'; section.className = 'panel supplement';
  section.innerHTML = `<summary>Timing and evidence record</summary>${timingMarkup(audit, record.target_date)}
    <details class="agent-details"><summary>Event definition</summary><p class="source-note">The event uses the next close-to-close log return and the lower-tail threshold from the 252 returns available through the previous session close. Source returns are masked as <code>[...]</code>.</p></details>
    <details class="agent-details"><summary>News timing · ${integer(news?.selected_article_rows)} selected</summary><p class="source-note">${escapeText(snapshot.news_versions)}</p><div class="table-wrap">${table(['Selected index', 'Published (UTC)'], (audit?.articles || []).map(r => [integer(r.index), escapeText(r.published_at)]))}</div></details>
    <details class="agent-details"><summary>Historical cases, memory outcomes, and calendar state</summary><h3>Historical references</h3><div class="table-wrap">${table(['Case', 'Case cutoff', 'Case target', 'Current window start'], (audit?.references || []).map(r => [escapeText(r.case_id), escapeText(r.case_cutoff), escapeText(r.case_target), escapeText(r.current_window_start)]))}</div><h3>Resolved memory outcomes</h3><div class="table-wrap">${audit?.memory.length ? table(['Memory', 'Target', 'Outcome available', 'Label'], audit.memory.map(r => [escapeText(r.decision_id), escapeText(r.memory_target_date), escapeText(r.outcome_available_at), r.label])) : '<p>No resolved memory cases in this input.</p>'}</div><h3>Event calendar</h3><div class="table-wrap">${audit?.calendar.length ? table(['Phase', 'Date', 'Status'], audit.calendar.map(r => [escapeText(r.phase), escapeText(r.date), escapeText(r.status)])) : '<p>No calendar entries.</p>'}</div></details>
    <details class="agent-details"><summary>Recorded inference and result version</summary><div class="table-wrap">${table(['Field', 'Saved record'], [['Version', escapeText(snapshot.label)], ['Tokens', integer(audit?.operation?.total_tokens)], ['Estimated USD', `$${fixed(audit?.operation?.cost_usd, 4)}`], ['Reconstructed component span', `${fixed(audit?.operation?.reconstructed_component_span_seconds, 1)} seconds`], ['Historical live completion', 'Unobserved']])}</div><div class="table-wrap">${table(['Stage', 'Model snapshot', 'Reasoning'], revision.summary.generation.map(r => [escapeText(r.stage), escapeText(r.response_model), escapeText(r.reasoning_effort)]))}</div><p class="source-note">Prompt presentation is available under each role. Snapshot ${escapeText(revision.manifest.snapshot_sha256.slice(0, 16))}.</p></details>`;
  $('case-detail').append(section);
}
