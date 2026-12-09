import assert from 'node:assert/strict';
import { fromLive } from '../src/lib/aggregate';
import { platformOf, summariseAds, costPer, trendRows } from '../src/lib/advertising';
import { parseSpendRows, parseSpendSheet, parseSheetDate } from '../src/lib/spend';
import { adsTakeaway } from '../src/lib/takeaway';
import { loadAdvertising } from '../src/lib/reports';

// platform rules: case-insensitive, organic is not paid
assert.equal(platformOf('Pinterest', 'organic'), null);
assert.equal(platformOf('pinterest', 'paid_social'), 'pinterest');
assert.equal(platformOf('Meta', 'Paid_Social'), 'meta');
assert.equal(platformOf('meta', 'untagged'), 'meta');
assert.equal(platformOf('google', 'cpc'), null);
assert.equal(platformOf('', ''), null);

// sheet parsing
assert.equal(parseSheetDate('2026-12-01'), '2026-12-01');
assert.equal(parseSheetDate('1/12/2026'), '2026-12-01');
assert.equal(parseSheetDate(46357), '2026-12-01'); // serial
const spend = parseSpendRows([
  ['2026-12-01', 'example', 'x', '', '', '', 99, 1, 1], // ignored
  ['2026-12-01', 'Meta', 'Camp A', 'Set', 'Ad 1', '', '$12.50', '1,500', 30],
  ['2026-12-02', 'meta', 'Camp A', 'Set', 'Ad 1', '', 10, 1000, 20],
  ['2026-12-02', 'pinterest', 'Board', 'Grp', 'Pin', '777', 8, 900, 9],
  ['not a date', 'meta', 'Camp A', '', 'Ad 1', '', 5, 1, 1],
  ['2026-11-30', 'meta', 'Camp A', '', 'Ad 1', '', 100, 1, 1], // outside range
]);
assert.equal(spend.length, 4);
assert.equal(spend[0].spend, 12.5);
assert.equal(spend[0].impressions, 1500);

const chk = parseSpendSheet([
  ['2026-12-01', 'meta', 'C', '', 'A', '', 1, 1, 1],
  ['2027-07-01', 'meta', 'C', '', 'A', '', 1, 1, 1], // future (swapped day/month)
  ['garbage', 'meta', 'C', '', 'A', '', 1, 1, 1],
  ['2026-12-01', 'tiktok', 'C', '', 'A', '', 1, 1, 1],
  ['2026-12-01', 'example', 'C', '', 'A', '', 1, 1, 1], // example row: silently ignored
  [],
], '2026-12-09');
assert.equal(chk.rows.length, 1);
assert.equal(chk.warnings.length, 3);
assert.match(chk.warnings[0], /could not be read.*row 4/);
assert.match(chk.warnings[1], /future.*row 3/);
assert.deepEqual(parseSpendSheet([['2026-12-01', 'meta', 'C', '', 'A', '', 1, 1, 1]], '2026-12-09').warnings, []);

const sub = (t: string, name: string, f: Record<string, string>) => fromLive({ displayName: name, dateSubmitted: t, publishedPath: '/x', formResponse: { State: 'WA', ...f } })!;
const subs = [
  sub('2026-12-01T02:00:00Z', 'Contact Form', { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'camp a', utm_content: 'AD 1', landing_page: '/interior' }),
  sub('2026-12-02T02:00:00Z', 'Sample Request Form', { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'Camp A', utm_content: 'Ad 1', landing_page: '/interior' }),
  sub('2026-12-02T03:00:00Z', 'Sample Request Form', { utm_source: 'pinterest', utm_medium: 'paid_social', utm_campaign: 'Board', utm_content: '777', landing_page: '/exterior' }),
  sub('2026-12-02T04:00:00Z', 'Contact Form', { utm_source: 'Pinterest', utm_medium: 'organic' }), // organic pin: not paid
  sub('2026-12-02T05:00:00Z', 'Contact Form', {}), // untracked
];
assert.equal(subs[4].utm, undefined);
const visits = [
  { source: 'meta', medium: 'paid_social', campaign: 'Camp A', content: 'Ad 1', sessions: 40 },
  { source: 'pinterest', medium: 'paid_social', campaign: 'Board', content: '777', sessions: 20 },
  { source: 'Pinterest', medium: 'organic', campaign: '(not set)', content: '(not set)', sessions: 5 },
];
const r = { from: '2026-12-01', to: '2026-12-07' };
const s = summariseAds(subs, spend, visits, r);
assert.equal(s.total.spend, 30.5);
assert.equal(s.total.clicks, 59);
assert.equal(s.total.visits, 60);
assert.equal(s.total.enquiries, 3);
assert.equal(s.byPlatform.meta.enquiries, 2);
assert.equal(s.byPlatform.pinterest.sample, 1);
assert.equal(costPer(s.byPlatform.meta), 22.5 / 2);
assert.equal(s.allEnquiries, 5);
assert.equal(s.untracked, 2);
// ads: names matched case-insensitively; pinterest on ad id and relabelled with the ad name
assert.equal(s.ads.length, 2);
const meta = s.ads.find((a) => a.platform === 'meta')!;
assert.deepEqual([meta.spend, meta.visits, meta.enquiries], [22.5, 40, 2]);
const pin = s.ads.find((a) => a.platform === 'pinterest')!;
assert.equal(pin.label, 'Pin');
assert.deepEqual([pin.spend, pin.visits, pin.enquiries], [8, 20, 1]);
assert.equal(s.campaigns.length, 2);
assert.deepEqual(s.pages.map((p) => [p.label, p.meta, p.pinterest]), [['/interior', 2, 0], ['/exterior', 0, 1]]);

// trend: daily buckets for a short range, monthly for a long one
const tr = trendRows(subs, spend, { '2026-12-01': 2, '2026-12-03': 1, '2026-11-20': 9 }, r);
assert.equal(tr.unit, 'day');
assert.equal(tr.rows.length, 7);
assert.deepEqual([tr.rows[0].spend, tr.rows[0].estimate, tr.rows[0].tagged], [12.5, 2, 1]);
const tm = trendRows(subs, spend, { '2026-11-20': 9, '2026-12-03': 1 }, { from: '2026-10-01', to: '2026-12-08' });
assert.equal(tm.unit, 'month');
assert.deepEqual(tm.rows.map((x) => [x.key, x.estimate]), [['2026-11', 9], ['2026-12', 1]].map(([a, b]) => [a, b]));

// takeaway + demo loader
const lines = adsTakeaway({ cur: s, prev: null, prevRange: r, spendOk: true, visitsOk: true, warnings: [], estimate: null, prevEstimate: null, trend: tr });
assert.match(lines[0], /\$30\.50/);
assert.match(lines[0], /3 enquiries/);
assert.match(lines[0], /\$10\.17 per enquiry/);
const lines2 = adsTakeaway({ cur: s, prev: null, prevRange: r, spendOk: true, visitsOk: true, warnings: [], estimate: 20, prevEstimate: null, trend: tr });
assert.match(lines2[0], /about 20 enquiries.*about \$1\.53 per enquiry/);
assert.match(lines2[1], /3 of these enquiries have been traced/);
const demo = await loadAdvertising({ DEMO_DATA: '1' } as any, { from: '2026-12-01', to: '2026-12-08' }, true);
assert.ok(demo.ok && demo.data.cur.total.spend > 0 && demo.data.cur.ads.length >= 3);
assert.ok(demo.ok && demo.data.estimate !== null && demo.data.trend.rows.length > 0);
console.log('advertising checks passed');
