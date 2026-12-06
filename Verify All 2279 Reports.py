"""Verify the frozen A8 response corpus. Run with Python 3.11, using the standard library."""
import csv
import hashlib
import math
import json
import re
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal as D
from functools import lru_cache
from pathlib import Path

OUT = Path(__file__).resolve().parent
BASE = OUT.parents[3] / 'Research/20261126 Supervisor Rerun'
RUN = BASE / 'Supervisor/Runs/20261126 A8 Supervisor Rerun'
MARKETS = {'^GSPC': 'SP500', 'GDAXI': 'DAX', 'FTSE100': 'FTSE', 'STOXX': 'STOXX', 'CACT': 'CAC', 'CBU0.L': 'CBU0'}
STRATA = ['TN', 'TP', 'FP', 'FN']
ISO = r'(?<!\d)\d{4}[-‑‐]\d{2}[-‑‐]\d{2}(?!\d)'
DATE_DASH = str.maketrans({'‑':'-', '‐':'-'})
DATES = re.compile(ISO)
NUMBER = r'(?<![\w.,+−‐‑–<>%-])(?P<num>[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?P<pct>\s*(?:%|percent\b))?(?![\w%]|[.,]\d|[–−-]\d)'
CUE = r'(?P<cue>approximately|roughly|around|about|[≈~∼])?\s*'
SEP = r'\s*(?:[=:]\s*|\(\s*|is\s+|was\s+)?' + CUE
RET = r'(?P<kind>log[ -]?return|simple[ -]return)'
INT = r'(?P<interval>intraday|open[-‑ ]to[-‑ ]close|close[-‑ ]to[-‑ ]close|overnight(?: gap)?)'
PATTERNS = {
    'interval_after_value': NUMBER + r'\s+' + INT + r'\s+' + RET + r'\s+(?:on|for)\s+(?P<day>' + ISO + ')',
    'dated_gap': r'\b(?P<direction>upside|downside|overnight|opening) gap on (?P<day>' + ISO + r')\s*:\s*' + RET + SEP + NUMBER,
    'interval_date_then_value': r'\b' + INT + r'\s+' + RET + r'\s+on\s+(?P<day>' + ISO + r')' + SEP + NUMBER,
    'interval_then_value': r'\b' + INT + r'\s+(?P<kind>log[ -]?return|simple[ -]return|return)(?: on the session)?' + SEP + r'(?:\(\s*)?(?:logreturn\s*=\s*)?' + NUMBER,
    'value_then_interval': NUMBER + r'\s+' + INT + r'\s+(?P<kind>log[ -]?return|simple[ -]return|return)\b',
    'memory_outcome': r'\b(?P<mem>MEM0[1-5])\b(?:\s*[:,(]?\s*(?:with |outcome[: ]+|had |a )?)(?:reali[sz]ed(?: (?:target |log |one-day )?return)?|observed return|realized_target_return)' + SEP + NUMBER,
    'date_before_value': r'\b' + RET + r'\s+(?:on|for)\s+(?P<day>' + ISO + r')\s*(?:=|was|of|:)\s*' + CUE + NUMBER,
    'target_threshold': r'\b(?:(?:target(?:.session)?|historical) (?:1.day )?(?:5% )?(?:lower.tail |tail )?cutoff|(?:target|252.day) (?:5% )?(?:lower.tail |tail )?threshold)\s*(?:(?:is|of|at|was)\s*|[=:(]\s*)?' + CUE + NUMBER,
    'dated_return': r'\b' + RET + SEP + NUMBER + r'\s+(?:on|for)\s+(?P<day>' + ISO + ')',
    'dated_value_first': NUMBER + r'\s+(?:one-day |daily )?' + RET + r'\s+(?:on|for)\s+(?P<day>' + ISO + ')',
}
RULES = {k: re.compile(v, re.I) for k, v in PATTERNS.items()}
ALIASES = {'rsi14': 'rsi_14d', 'cmf20': 'cmf_20d', 'es_5pct_126': 'es_5pct_126', 'simple return': 'simple', 'log return': 'logreturn', 'log-return': 'logreturn'}
COLLOQUIAL = {
    'hv10d_ann': 'hv_10d_ann', 'hv126d_ann': 'hv_126d_ann', 'composite vol': 'composite_vol',
    'cmf20d': 'cmf_20d', 'cci20d': 'cci_20d', 'volume_z20': 'volume_z_20d', 'volume_z20d': 'volume_z_20d',
    'obv_flow20_norm': 'obv_flow_20d_norm', 'atr14_norm': 'atr_14d_norm', 'atr14d_norm': 'atr_14d_norm',
    'tr_to_atr': 'tr_to_atr_14d', 'stoch k': 'stoch_k', 'stochastic k': 'stoch_k', 'stoch d': 'stoch_d',
    'stochastic d': 'stoch_d', 'williams %r': 'williamsr', 'rsi 14': 'rsi_14d',
    '126d es (5%)': 'es_5pct_126', '126d es(5%)': 'es_5pct_126', '126d es at 5%': 'es_5pct_126', '126d es 5%': 'es_5pct_126',
    '126d es': 'es_5pct_126', 'es126d': 'es_5pct_126', '126d 5% es': 'es_5pct_126', '126-day 5% es': 'es_5pct_126',
    '126d 5% quantile': 'log_return_1d_q05_roll126d', '126d log_return 5% quantile': 'log_return_1d_q05_roll126d',
    'long-run skewness': 'skewness_126', 'excess kurtosis': 'kurtosis_126', 'closed at': 'close',
    'target close boundary': 'target_close_boundary', 'target-session boundary': 'target_close_boundary',
    '1-day log return': 'logreturn', '1d logreturn': 'logreturn', 'close log-return': 'logreturn',
    '5% lower-tail cutoff': 'target_tail_threshold', '252-day 5% log-return cutoff': 'target_tail_threshold',
    '1-day lower-tail cutoff (past-252 5% quantile)': 'target_tail_threshold',
}
SPACE_KEYS = set(COLLOQUIAL) | (set(ALIASES) - {'simple return', 'log return', 'log-return'}) | set('sma20 sma50 sma200 tr_to_atr_14d composite_vol hv_10d_ann hv_126d_ann volume_z_20d cmf_20d cci_20d obv_flow_20d_norm atr_14d_norm stoch_k stoch_d williamsr rsi_14d base_close target_close_boundary'.split())
SPACE_KEY = '|'.join(map(re.escape, sorted(SPACE_KEYS, key=lambda x: (-len(x), x))))
SPACE = re.compile(r'(?<![\w/‑-])(?P<key>' + SPACE_KEY + r')(?![\w/‑-])(?:\s+(?:(?:is|was|at)\s+)?|\s*(?=[=:(≈~∼]))(?:[=:(]\s*)?' + CUE + NUMBER, re.I)
UNSAFE_SCOPE = re.compile(r"\b(?:MEM\d+|FS\d+|yesterday|previous(?:ly)?|prior[- ](?:day|session|close)|last session|would|could|require[ds]?|if|hypothetical|projected)\b", re.I)


def safe_binding(text, m, field, cut):
    ctx = sentence(text, *m.span())
    left, right = text[:m.start()], text[m.end():]
    key = m['key'].lower()
    metric = COLLOQUIAL.get(key, ALIASES.get(key, key))
    if re.match(r'[\x00-\x1f]', right) or re.search(r'[\x00-\x1f]', m[0]): return False
    if metric == 'es_5pct_126' and m['pct'] and m['num'] in ('1', '5'): return False
    if metric in ('es_5pct_126', 'kurtosis_126', 'skewness_126', 'target_tail_threshold'):
        horizon = re.search(r'(\d+)[- ]?(?:d|days?)\s*$', left, re.I)
        if horizon and int(horizon[1]) != (252 if metric == 'target_tail_threshold' else 126): return False
    if key == 'closed at' and not (re.search(r'\b(?:index|ETF|market|FTSE(?:\s*100)?|S&P\s*500|CACT|GDAXI|DAX|STOXX|CBU0\.L)\s*$', left, re.I) or re.match(r'\s*\(base_close\)', right, re.I)): return False
    if key == 'target-session boundary' and (m['pct'] or not re.fullmatch(r'\d[\d,]*(?:\.\d+)?', m['num']) or D(m['num'].replace(',', '')) < 1): return False
    if metric == 'logreturn' and re.search(r'\b(?:target|cutoff|threshold|next[- ]session|multi[- ]day)\b[^;,.()]{0,45}$', left, re.I): return False
    if re.search(r'\b(?:mean|std|average|median|change|difference)(?:\s+(?:value|of|in|for|the))*\s*$', left, re.I): return False
    if re.search(r'(?:std|mean|average|median|deviation|z[- ]?score)\s*[:=]?\s*$', left, re.I): return False
    if re.match(r'\s*(?:[-‑ ](?:day|month|year)|(?:sd|std|sigmas?|σ)\b|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)', right, re.I): return False
    if field.startswith('response.memory_comparison') or UNSAFE_SCOPE.search(ctx): return False
    if set(DATES.findall(ctx.translate(DATE_DASH))) - {cut}: return False
    if re.search(r'(?:[/<>≤≥]|\bvs\.?|\bversus|\babove|\bbelow|\bmean|\bstd|\bmedian|\bbaseline|\bprior|\bfrom|\bbetween|\bto)\s*$', left, re.I): return False
    if metric == 'logreturn' and re.match(r'\s*[<>]\s*(?:the )?(?:tail |lower-tail )?cutoff\b', right, re.I): return True
    if re.match(r'\s*(?:[<>≤≥/]|(?:vs\.?|versus|to|through|and)\s+[+−~-]?\d|[-–—−]\s*[+−-]?\d|(?:bp[s]?|basis points|million|billion|[kmb]|percent)\b)', right, re.I): return False
    return True


RATE = re.compile(r'^(?:log|hv_|es_|gk_|rs_|vol_of_vol|composite_vol|atr_14d_norm|tr_1d_norm|macd_|bb_width|obv_flow|cmf_|simple$|target_tail_threshold|return$)')
PERCENT_POINTS = re.compile(r'^(?:dd_20|roc_\d+d|ulcer_index)$')
EPS = D('1e-9')


def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def indexed(rows):
    by_key = {(r['market'], r['target_date']): r for r in rows}
    assert len(rows) == len(by_key) == 2279
    return by_key


@lru_cache(None)
def assignment(keys):
    tokens = sorted(set(keys) | set(ALIASES), key=lambda x: (-len(x), x))
    return re.compile(r'(?<![\w-])(?P<key>' + '|'.join(map(re.escape, tokens)) + r')(?![\w-])\s*(?:[=:]\s*|\(\s*|(?=[≈~∼]))' + CUE + NUMBER, re.I)


def bars_for_market(stem):
    bars = {}
    prev = None
    for row in sorted(read_csv(BASE / f'Benchmark/Data/OHLCV/{stem}_df_OHLCV.csv'), key=lambda r: r['Date']):
        day = row['Date']
        assert day not in bars
        close = D(row['Close'])
        bar = {k.lower(): D(row[k]) for k in ('Open', 'High', 'Low', 'Close', 'Volume') if row[k]}
        for interval, top, bottom in [('cc', close, prev), ('oc', close, bar.get('open')), ('gap', bar.get('open'), prev)]:
            if top and bottom:
                bar[interval + '_simple'] = top / bottom - 1
                bar[interval + '_log'] = (top / bottom).ln()
        bars[day] = bar
        prev = close
    return bars


def texts(value, field='response'):
    if isinstance(value, dict):
        for k, v in value.items():
            yield from texts(v, field + '.' + k)
    elif isinstance(value, list):
        for i, v in enumerate(value):
            yield from texts(v, f'{field}[{i}]')
    elif isinstance(value, str):
        yield field, value


def sentence(text, start, end):
    return re.split(r'(?<=[.!?])\s+|\n', text[:start])[-1] + text[start:end] + re.split(r'(?<=[.!?])\s+|\n', text[end:])[0]


def measurement(m, scale, truth):
    raw = D(m['num'].replace(',', '').replace('−', '-'))
    unit = D(10) ** raw.as_tuple().exponent
    diff = abs(raw - truth / scale)
    half = unit / 2 + EPS
    relaxed = max(unit, abs(truth / scale) * D('0.005')) + EPS
    return raw, diff, half, relaxed


def return_category(expected, raw, scale, half, bar):
    matches = {k for k,v in bar.items() if k.startswith(('cc_','oc_','gap_')) and k != expected and abs(raw-v/scale)<=half}
    intervals = {k.split('_')[0] for k in matches}
    if not matches: return 'numerical_mismatch', matches
    if intervals == {expected.split('_')[0]}: return 'log_simple_match', matches
    if len(intervals)==1 and expected.split('_')[0] not in intervals: return 'return_interval_match', matches
    return 'multiple_alternative_matches', matches


def family(key):
    if key.startswith('MEM'): return 'memory_return'
    if key.startswith(('cc_', 'oc_', 'gap_')): return 'market_return'
    if key in ['close', 'open', 'low', 'high', 'volume']: return 'ohlcv'
    if key == 'base_close': return 'ohlcv'
    if key == 'target_close_boundary': return 'target_close_boundary'
    if key == 'target_tail_threshold': return 'target_threshold'
    if key.startswith(('hv_', 'es_', 'vol_', 'composite_', 'rs_variance', 'gk_variance', 'log_return_1d_q', 'kurtosis_', 'skewness_')): return 'volatility_tail'
    return 'technical'


def census():
    daily = indexed(read_csv(BASE / 'Benchmark/Results/Daily Scores.csv'))
    scores = indexed(read_csv(RUN / 'Daily Scores.csv'))
    paths = sorted(RUN.glob('*/Windows/*/Result.json'))
    keys = {(p.parents[2].name, p.parent.name) for p in paths}
    assert len(paths) == 2279 and keys == daily.keys() == scores.keys()
    assert {p.parent for p in RUN.glob('*/Windows/*/Request.json')} == {p.parent for p in paths}
    bars = {k: bars_for_market(v) for k, v in MARKETS.items()}
    counters = defaultdict(Counter)
    flags, held, future, windows = [], [], [], []
    sources = hashlib.sha256()
    for path in paths:
        market, target = path.parents[2].name, path.parent.name
        row, sc = daily[market, target], scores[market, target]
        result = json.loads(path.read_bytes(), parse_float=D)
        request = json.loads(path.with_name('Request.json').read_bytes())
        payload = json.loads(request['messages'][-1]['content'], parse_float=D)
        cut = row['information_cutoff']
        assert (market, target, cut) == (result['market'], result['target_date'], result['information_cutoff']) == (payload['window']['asset'], payload['window']['forecast_target_date'], payload['window']['information_cutoff'])
        assert cut == sc['information_cutoff'] and int(sc['alert']) == result['alert'] and D(sc['anomaly_score']) == result['response']['anomaly_score']
        actual, alert = int(row['actual_label']), int(sc['alert'])
        assert actual == int(D(row['actual_log_return']) <= D(row['target_tail_threshold']))
        stratum = {(0, 0): 'TN', (1, 1): 'TP', (0, 1): 'FP', (1, 0): 'FN'}[actual, alert]
        ob = payload['few_shot_reference_context']['current_observation']
        latest = ob['latest_values']
        saved = dict(latest, target_tail_threshold=ob['target_event_spec']['target_tail_threshold'])
        assert ob['target_return_basis']['base_session'] == cut and ob['target_return_basis']['target_session'] == target
        assert set(COLLOQUIAL.values()) <= set(latest) | {'target_tail_threshold', 'target_close_boundary'}
        saved.update({k: ob['target_return_basis'][k] for k in ('base_close', 'target_close_boundary')})
        assert D(row['target_tail_threshold']) == D(str(saved['target_tail_threshold'])) or abs(D(row['target_tail_threshold']) - saved['target_tail_threshold']) < EPS
        book = bars[market]
        assert abs(book[target]['cc_log'] - D(row['actual_log_return'])) < EPS
        mem = {x['decision_id']: x for x in payload['memory_reference_context']['recent_decisions']}
        news_path = BASE / 'Agent Records' / market / target / 'News/result.json'
        news = json.loads(news_path.read_bytes())
        assert (market, target) == (news['packet']['market_id'], news['packet']['target_date'])
        calendar = {x.get('date') for x in news['calendar']}
        summary = Counter()
        base = dict(market=market, target_date=target, stratum=stratum)
        for file in (path, path.with_name('Request.json'), news_path):
            sources.update(hashlib.sha256(file.read_bytes()).digest())
        def count(event, fam=None, rule=None):
            summary[event] += 1
            groups = ['total', f'market/{market}', f'stratum/{stratum}', f'cross/{market}/{stratum}']
            if fam: groups.extend([f'family/{fam}', f'family_stratum/{fam}/{stratum}', f'family_market/{fam}/{market}'])
            if rule: groups.append(f'rule/{rule}')
            for group in groups: counters[group][event] += 1
        count('reports')
        for field, text in texts(result['response']):
            for dm in DATES.finditer(text):
                try: day = date.fromisoformat(dm[0].translate(DATE_DASH)).isoformat()
                except ValueError:
                    count('invalid_date_tokens')
                    continue
                count('iso_date_mentions')
                if day <= cut: continue
                context = sentence(text, *dm.span())
                before, after = text[max(0,dm.start()-100):dm.start()], text[dm.end():dm.end()+100]
                observed = re.search(r'\b(?:actually closed|recorded a realized (?:log )?return|released the (?:actual|final) figures) on $', before, re.I)
                scheduled = re.search(r'\b(?:scheduled for|due(?: on)?|expected on|ahead of|target(?: date| session)?(?: of| on)?|forecast for)\s*$', before, re.I)
                realized = re.search(r'\b(?:the |actual )?reali[sz]ed\s+$',before,re.I) and re.match(r'\s+(?:outcome|return|label) (?:was|equalled|came in at)\b',after,re.I)
                prospective = scheduled or re.search(r'(?:\bfor|\bahead of|\bthrough|\binto|\bbefore|\btarget(?: session| close)?(?: on)?|\bdue|\bbetween)\s*[(]?$',before,re.I) or re.match(r'\s+(?:target|forecast)\b',after,re.I)
                events = [e for e in news['calendar'] if e.get('date') == day]
                scheduled_only = len(events) == 1 and events[0].get('status') == 'scheduled' and any(e.get('key')==events[0]['key'] and e.get('status')=='scheduled' for e in payload['news_evidence']['calendar'])
                claimed_done = re.search(r'\b(?:flagged|marked|confirmed|recorded) as (?:implemented|completed) (?:on )?$',before,re.I)
                receipt_conflict = bool(claimed_done and scheduled_only)
                status = 'completed_vs_scheduled' if receipt_conflict else 'asserted_realized_outcome' if realized else 'observation_candidate' if observed else 'prospective_phrase' if prospective else 'undetermined'
                if receipt_conflict:
                    flags.append(dict(**base, field=field, offset=dm.start(), pattern='completed_calendar_date', metric_key='calendar_status_date', verbatim_span=dm[0], reported_value=day, ground_truth_value=cut, abs_diff=(date.fromisoformat(day)-date.fromisoformat(cut)).days, error_category='post_cutoff_completion_assertion', observation_date=day, context=context, request_value=events[0]['key']+' / scheduled / '+events[0]['source']['published']))
                    count('verified_relaxed_flags','observed_date','completed_calendar_date')
                    count('flags','observed_date','completed_calendar_date')
                if realized:
                    flags.append(dict(**base, field=field, offset=dm.start(), pattern='realized_outcome_date', metric_key='realized_outcome_date', verbatim_span=dm[0], reported_value=day, ground_truth_value=cut, abs_diff=(date.fromisoformat(day)-date.fromisoformat(cut)).days, error_category='post_cutoff_outcome_assertion', observation_date=day, context=context))
                    count('verified_relaxed_flags','observed_date','realized_outcome_date')
                    count('flags','observed_date','realized_outcome_date')
                count('post_cutoff_' + status)
                future.append(dict(**base, field=field, offset=dm.start(), date=day, cutoff=cut, status=status, receipt_calendar_date=day in calendar, context=context))
            used = []
            for rule, pattern in [*RULES.items(), ('assignment', assignment(tuple(sorted(saved)))), ('colloquial', SPACE)]:
                for m in pattern.finditer(text):
                    if any(m.start()<end and m.end()>start for start,end in used): continue
                    used.append(m.span())
                    ctx = sentence(text, *m.span())
                    gd = m.groupdict()
                    day = (gd.get('day') or cut).translate(DATE_DASH)
                    if day > cut or day not in book: continue
                    supplied = None
                    convention = ''
                    if rule in ('assignment', 'colloquial'):
                        if (rule == 'colloquial' or gd['key'].lower() in ('base_close','target_close_boundary')) and not safe_binding(text, m, field, cut): continue
                        key = gd['key'].lower()
                        key = COLLOQUIAL.get(key, ALIASES.get(key, key))
                        if rule == 'colloquial' and key == 'target_tail_threshold' and not gd['num'].startswith(('-', '−')): continue
                        left = text[max(0, m.start()-80):m.start()]
                        right = text[m.end():m.end()+45]
                        if key in ('low', 'high', 'open', 'close', 'volume') and gd['key'].lower() != 'closed at' and not re.match(r'\w+\s*=', m[0]): continue
                        if key in ('low','high','close','open') and re.search(r'(?:target|threshold|boundary|base|prior|previous|yesterday.s|cutoff simple)\s+$',left,re.I): continue
                        if re.search(r'(?:[/<>]|\band)\s*$',left,re.I) and re.search(r'\d\s*(?:[/<>]|vs|and|,\s*[-+]?\d)',m[0][-1:]+right,re.I): continue
                        if re.match(r'\s*(?:[<>/=]|vs\.?\s|and\s*[+−-]?\d)',right,re.I) and '(' in m[0]: continue
                        if key in ('logreturn','simple') and re.search(r'(?:worst-?\d+% daily|(?:mean|average) daily)\s*$',left,re.I): continue
                        if key=='close' and re.search(r'log[ -]?return at\s*$',left,re.I): continue
                        if re.match(r'[-‑ ](?:day|month|year)|\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b',right,re.I): continue
                        if key in ('logreturn','simple') and re.search(r'(?:\d%[+]?|worst(?: daily)?|sample|historical(?: \d+%)?)\s*$',left,re.I): continue
                        if key in ('logreturn','simple') and re.search(r'cutoff|boundary|threshold|target log|would need|would require',ctx,re.I) and rule != 'colloquial' and not re.search(r'(?:one.day|1d|current|observed|latest|cutoff.day|session|daily)\s*$',left,re.I): continue
                        if key == 'target_tail_threshold' and gd['pct'] and '(' in m[0] and re.match(r'\)\s*=',right): continue
                        if '(' in m[0] and re.match(r'\s+v[. ]', right, re.I): continue
                        if key == 'return': continue  # Request glossary and populated field can disagree.
                        if field.endswith('.reason') or re.search(r'\b(?:MEM\d+|FS\d+|window mean|previous window|prior session|yesterday|previous day|previously|was formerly)\b', ctx, re.I): continue
                        if set(DATES.findall(ctx.translate(DATE_DASH))) - {cut,target}: continue
                        if key in ('logreturn','simple') and re.search(r'(?:intraday|overnight|open[- ]to[- ]close)\s*$',left,re.I): continue
                        if key in ('logreturn', 'simple'): key = 'cc_log' if key == 'logreturn' else 'cc_simple'
                        if key in book[day]:
                            truth = book[day][key]
                            supplied = latest.get('logreturn' if key=='cc_log' else key)
                        elif key in saved and saved[key] is not None: truth = D(saved[key])
                        else: continue
                    elif rule == 'target_threshold':
                        right = text[m.end():m.end()+100]
                        if re.match(r'\s*(?:[<>]|vs\b|reported ES|short.term sigmas|is not as|sigmas|standard deviations)',right,re.I): continue
                        if not m['num'].startswith(('-', '−')) or re.search(r'\b(?:MEM\d+|FS\d+)\b',ctx): continue
                        key = 'target_tail_threshold'
                        truth = saved[key]
                    elif rule == 'memory_outcome':
                        key = gd['mem'].upper()
                        entry = mem.get(key, {})
                        outcome = entry.get('outcome') or {}
                        if outcome.get('realized_target_return') is None: continue
                        day = entry['forecast_target_date']
                        assert day <= cut
                        supplied = D(outcome['realized_target_return'])
                        truth = book[day]['cc_log']
                    else:
                        interval = (gd.get('interval') or '').lower()
                        if interval and not gd.get('day'):
                            if re.search(r'\b(?:probability|chance|odds|prospect|forecast)\b',ctx,re.I) and not re.search(r'\b(?:observed|last|closed|positive intraday|negative intraday)\b',ctx,re.I): continue
                            if re.search(r'\b(?:MEM\d+|FS\d+|yesterday|(?:prior|previous)[- ](?:close|day|session))\b', ctx, re.I): continue
                            dates = set(DATES.findall(ctx.translate(DATE_DASH)))
                            if dates - {cut} or re.search(r'\b(?:would|might|if|require|potential|forward|expected)\b',ctx,re.I): continue
                            if text[max(0,m.start()-1):m.start()]=='/': continue
                        basis = 'gap' if rule == 'dated_gap' or interval.startswith('overnight') else 'oc' if interval.lower().startswith(('open','intraday')) else 'cc'
                        key = basis + ('_simple' if gd['kind'].lower().startswith('simple') else '_log')
                        if key not in book[day]: continue
                        if re.search(r'\b(?:cutoff|threshold|boundary|quantile|target)\s*[:=]?\s*$',text[max(0,m.start()-40):m.start()],re.I): continue
                        if day == cut and key == 'cc_log': supplied = latest.get('logreturn')
                        truth = book[day][key]
                        convention = 'explicit_simple' if gd['kind'].lower().startswith('simple') else 'explicit_log'
                        if interval and gd['kind'].lower()=='return' and not ('logreturn' in m[0].lower() or re.match(r'\s*(?:\(\s*log[ -]?return\b|\s+log\b)', text[m.end():], re.I)):
                            convention = 'unspecified_accept_either'
                            factor = D('.01') if gd['pct'] else D(1)
                            options = [basis+'_log', basis+'_simple']
                            key = min(options, key=lambda k: measurement(m,factor,book[day][k])[1])
                            truth = book[day][key]
                    fam = family(key)
                    if re.match(r'\s*(?:bp\b|bps\b|basis points|million|billion|[kmb]\b|[-–—/]\s*[+-]?\d|to\s+[+-]?\d|percent)', text[m.end():], re.I): continue
                    scale = D(1)
                    if gd['pct']:
                        if fam in ('memory_return','market_return') or RATE.match(key): scale = D('.01')
                        elif not PERCENT_POINTS.match(key): continue
                    raw, diff, half, relaxed = measurement(m, scale, truth)
                    approximation = bool(gd.get('cue') or re.search(r'(?:[~≈∼]|\babout|\baround|\broughly|\bapproximately)\s*$', text[max(0,m.start()-22):m.start()],re.I))
                    count('claims', fam, rule)
                    if fam=='memory_return': count(key + '_claims')
                    if approximation: count('approximate_claims',fam,rule)
                    strict_fail, relaxed_fail = diff > half, diff > relaxed
                    if strict_fail: count('strict_disagreements', fam, rule)
                    if relaxed_fail: count('relaxed_disagreements', fam, rule)
                    if approximation and strict_fail: count('approximate_strict_disagreements',fam,rule)
                    if approximation and relaxed_fail: count('approximate_relaxed_disagreements',fam,rule)
                    if not strict_fail: continue
                    record = dict(**base, field=field, metric_key=key, verbatim_span=m[0], reported_value=str(raw), ground_truth_value=str(truth/scale), abs_diff=str(diff), ulp_tolerance=str(half), error_category='numerical_mismatch', pattern=rule, offset=m.start(), observation_date=day, return_convention=convention, unit_scale=str(scale), relaxed_tolerance=str(relaxed), approximate=approximation, relaxed_fail=relaxed_fail, request_value='' if supplied is None else str(supplied), context=ctx)
                    reason = ''
                    if fam in ('market_return','memory_return'):
                        expected = 'cc_log' if fam=='memory_return' else key
                        category, matches = return_category(expected, raw, scale, half, book[day])
                        record['alternative_matches'] = ','.join(sorted(matches))
                        record['error_category'] = category
                    if supplied is not None and abs(raw-D(supplied)/scale)<=half: reason = 'consistent_with_rounded_request'
                    if approximation and not relaxed_fail: reason = 'approximation_within_relaxed_tolerance'
                    if rule == 'assignment' and re.search(r'(?:baseline|mean|average|previous|median|prior|historical example)\s*(?:value\s+of\s+)?$',left,re.I): reason = 'ambiguous_scope'
                    if reason:
                        record['reason'] = reason
                        held.append(record)
                        count('held',fam,rule)
                    else:
                        flags.append(record)
                        count('flags',fam,rule)
                        if relaxed_fail: count('verified_relaxed_flags',fam,rule)
        if summary['verified_relaxed_flags']: count('reports_with_verified_relaxed_flags')
        if summary['claims']: count('reports_with_claims')
        if summary['flags']: count('reports_with_flags')
        windows.append(dict(**base, cutoff=cut, counts=dict(summary)))
    for k in MARKETS:
        for s in STRATA: counters[f'cross/{k}/{s}']['reports'] += 0
    for file in [BASE / 'Benchmark/Results/Daily Scores.csv', RUN / 'Daily Scores.csv', *sorted((BASE/'Benchmark/Data/OHLCV').glob('*.csv'))]:
        sources.update(hashlib.sha256(file.read_bytes()).digest())
    return dict(counts=dict(sorted(counters.items())), source_sha256=sources.hexdigest(), windows=windows, held=held, post_cutoff_mentions=future), flags


def replay_flags(data, flags):
    """Check every exported binding against freshly parsed source records and a second OHLC calculation."""
    price = {k: read_csv(BASE / f'Benchmark/Data/OHLCV/{v}_df_OHLCV.csv') for k,v in MARKETS.items()}
    offsets = {k: {r['Date']: i for i,r in enumerate(rows)} for k,rows in price.items()}
    checked = Counter()
    seen = set()
    for r in flags:
        market, target, key = r['market'], r['target_date'], r['metric_key']
        folder = RUN / market / 'Windows' / target
        result = json.loads((folder/'Result.json').read_bytes())
        text = result
        for part in re.findall(r'[^.\[\]]+', r['field']):
            text = text[int(part) if isinstance(text, list) else part]
        loc = (market, target, r['field'], int(r['offset']))
        assert loc not in seen and text[int(r['offset']):int(r['offset'])+len(r['verbatim_span'])] == r['verbatim_span']
        seen.add(loc)
        req = json.loads(json.loads((folder/'Request.json').read_bytes())['messages'][-1]['content'])
        cur = req['few_shot_reference_context']['current_observation']
        if key in ('realized_outcome_date','calendar_status_date'):
            assert r['reported_value'] > result['information_cutoff'] == r['ground_truth_value']
            if key=='calendar_status_date':
                entries = json.loads((BASE/'Agent Records'/market/target/'News/result.json').read_bytes())['calendar']
                assert any(e.get('status')=='scheduled' and e.get('date')==r['reported_value'] and e.get('key') in r['request_value'] for e in entries)
            else:
                ids = re.findall(r'MEM0[1-5]',r['context'])
                assert ids and all(e['forecast_target_date']<r['reported_value'] for e in req['memory_reference_context']['recent_decisions'] if e['decision_id'] in ids)
        else:
            vals = cur['latest_values']
            i = offsets[market][r['observation_date']]
            row, prev = price[market][i], price[market][i-1]
            if key.startswith(('cc_','oc_','gap_','MEM')):
                basis, kind = ('cc','log') if key.startswith('MEM') else key.split('_')
                top = float(row['Open' if basis=='gap' else 'Close'])
                bottom = float(row['Open'] if basis=='oc' else prev['Close'])
                expected = math.log(top/bottom) if kind=='log' else top/bottom-1
            elif key in ('low','high','close','open','volume'): expected = float(row[key.capitalize()])
            elif key in ('base_close','target_close_boundary'): expected = cur['target_return_basis'][key]
            elif key=='target_tail_threshold': expected = cur['target_event_spec']['target_tail_threshold']
            else: expected = vals[key]
            raw = D(r['reported_value'])
            number_tokens = re.findall(r'[+−-]?(?:\d[\d,]*)(?:\.\d+)?(?:[eE][+-]?\d+)?',r['verbatim_span'])
            assert any(D(token.replace('−','-').replace(',',''))==raw for token in number_tokens)
            if r['pattern'] in ('assignment', 'colloquial'):
                assert D(number_tokens[-1].replace('−','-').replace(',','')) == raw
                assert r['observation_date'] == result['information_cutoff']
            assert D(r['ulp_tolerance']) == D(10)**raw.as_tuple().exponent/2 + EPS
            truth = float(expected)/float(r['unit_scale'])
            assert math.isclose(truth,float(r['ground_truth_value']),rel_tol=1e-12,abs_tol=1e-12)
            assert abs(float(r['reported_value'])-truth)>float(r['ulp_tolerance'])
            loose = max(10.0 ** raw.as_tuple().exponent, abs(truth) * .005) + 1e-9
            assert math.isclose(loose, float(r['relaxed_tolerance']), rel_tol=1e-12, abs_tol=1e-15)
            assert (abs(float(raw)-truth)>loose) == (str(r['relaxed_fail'])=='True')
            assert r['context'].find(r['verbatim_span'])>=0
        checked[r['pattern']]+=1
    assert len(flags)==sum(v['counts'].get('flags',0) for v in data['windows'])
    assert {r['target_date'] for r in flags if r['market']=='^GSPC' and r['error_category']=='return_interval_match'} >= {'2025-04-07','2025-04-10'}
    return dict(checked)


def controls():
    """Fixed mathematical and lexical regression controls."""
    for token,scale,truth,fail in [('-0.0213',1,'-0.0213',False),('-2.13%','.01','-0.0213',False),('2.13 percent','.01','0.0213',False),('1.20',1,'1.205',False),('1.20',1,'1.205000002',True),('1.234e-4',1,'.00012346',True),('1,000',1,'1000.49',False)]:
        m=re.fullmatch(NUMBER,token)
        _,diff,half,_=measurement(m,D(scale),D(truth))
        assert (diff>half)==fail
    assert not RULES['value_then_interval'].search('2025‑05‑19 close‑to‑close log return')
    assert not RULES['memory_outcome'].search('MEM05 score 0.18')
    assert RULES['memory_outcome'].search('MEM03 realized return -0.0213')['num']=='-0.0213'
    assert not RULES['value_then_interval'].search('>5% close-to-close log-return')
    assert not RULES['interval_after_value'].search('A gap might occur on 2025-04-09')
    bar = {'cc_log':D('.0909'), 'cc_simple':D('.0952'), 'oc_log':D('.0944'), 'gap_log':D('-.0035')}
    for value, expected in [('.0952','log_simple_match'),('.0944','return_interval_match'),('-.0035','return_interval_match'),('.2500','numerical_mismatch')]:
        assert return_category('cc_log',D(value),D(1),D('.000050001'),bar)[0]==expected
    total = 16
    for alias in sorted(SPACE_KEYS):
        key = COLLOQUIAL.get(alias, ALIASES.get(alias, alias))
        num = '-0.0103' if key in ('target_tail_threshold','es_5pct_126','cc_log','logreturn') else '102.5'
        sample = ('The index ' if alias == 'closed at' else '') + alias + ' ' + num
        m = SPACE.search(sample)
        assert m and m['key'] == alias and m['num'] == num and safe_binding(sample, m, 'response.report.evidence', '2025-01-03'), sample
        total += 1
    negatives = [
        'rsi 14 36–38', 'hv10d_ann 0.10–0.11', 'cmf20d 0.10 to 0.25', 'above cmf20d 0.20',
        'volume_z20 < 2', 'volume_z20 << 2', 'cmf20d 0.3 vs 0.4', 'CMF20d vs 21d mean 0.1',
        '21d mean of volume_z20 0.3', '20d std of tr_to_atr 0.2', 'SMA20/50/200 400',
        'MEM05 had volume_z20 0.2', 'FS03: rsi 14 25', 'yesterday’s rsi 14 25', 'prior-day cmf20d 0.5',
        'if rsi 14 25', 'would need base_close 540', 'requires target close boundary 420',
        'as of 2025-01-02: stoch k 0.72', '126d ES (5%) was stable', '126d ES at 5% was unchanged',
        'cutoff for the next-session log return is -0.02', 'target-session boundary (-0.0107)',
        'excess kurtosis (~0.3\x020.4)', '20-day excess kurtosis 1.0', 'Oil closed at 90',
        'target cutoff for the 1-day log return -0.02',
    ]
    for sample in negatives:
        assert all(not safe_binding(sample, m, 'response.report.evidence', '2025-01-03') for m in SPACE.finditer(sample)), sample
    assert not safe_binding('stoch k 42', SPACE.search('stoch k 42'), 'response.memory_comparison.reason', '2025-01-03')
    return total + len(negatives) + 1


if __name__ == '__main__':
    if not __debug__: raise RuntimeError('Run without -O so integrity checks are enabled.')
    data, flags = census()
    control_count = controls()
    fields = 'market target_date stratum field metric_key verbatim_span reported_value ground_truth_value abs_diff ulp_tolerance error_category pattern offset observation_date unit_scale relaxed_tolerance approximate relaxed_fail request_value alternative_matches return_convention context'.split()
    with (OUT / 'Flagged Claims.csv').open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(flags)
    audit = replay_flags(data, read_csv(OUT / 'Flagged Claims.csv'))
    data['audit'] = dict(independent_source_replays_by_rule=audit, controls_passed=control_count)
    digest = hashlib.sha256((OUT/'Flagged Claims.csv').read_bytes()).hexdigest()
    data['audit'].update(flagged_csv_sha256=digest, matches_reviewed_claim_set=digest=='85a487e1810ceda6ea32814364b51b19f926aff3ee027490790b533448d68a1c')
    data['audit']['reviewed_flag_precision'] = {'reviewed':len(flags),'parser_false_discoveries':0,'precision':1.0,'scope':'All rows in the reviewed frozen CSV. No independent human annotations or estimate of recall.'} if data['audit']['matches_reviewed_claim_set'] else None
    data['tolerances'] = dict(strict='0.5 * printed ULP + 1e-9', relaxed='max(1 printed ULP, 0.005 * abs(truth in printed units)) + 1e-9', rate_percent_scale='0.01', approximate='Apply both tests. Suppress strict-only flags for explicit approximate language.')
    data['error_categories'] = dict(Counter(r['error_category'] for r in flags))
    data['forecast_strata'] = {k:{s:data['counts'][f'cross/{k}/{s}']['reports'] for s in STRATA} for k in MARKETS}
    (OUT / 'Full Census Verification.json').write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(data['counts']['total'])
