// Paid advertising: joins platform spend (Google Sheet), visits (GA4) and enquiries (Webflow forms, via campaign tags on the ad link).
import { daysBetween, dayKey, inRange, shiftDay, type Range, type Sub } from './aggregate';
import type { AdVisit } from './ga4';
import type { Platform, SpendRow } from './spend';

const META = new Set(['meta', 'facebook', 'fb', 'instagram', 'ig']);
/** Which paid platform a campaign tag belongs to. Case-insensitive; organic and referral traffic is not paid. */
export function platformOf(source?: string, medium?: string): Platform | null {
  const s = (source ?? '').trim().toLowerCase();
  const m = (medium ?? '').trim().toLowerCase();
  if (!/paid|cpc|ppc|untagged/.test(m)) return null;
  if (META.has(s)) return 'meta';
  if (s === 'pinterest') return 'pinterest';
  return null;
}

const key = (s: string) => s.trim().toLowerCase();
const NOT_SET = new Set(['', '(not set)', '(untagged)', 'untagged', '(none)']);
const clean = (s: string) => (NOT_SET.has(key(s)) ? '' : s.trim());

export type Totals = { spend: number; clicks: number; impressions: number; visits: number; enquiries: number; sample: number; contact: number };
const zero = (): Totals => ({ spend: 0, clicks: 0, impressions: 0, visits: 0, enquiries: 0, sample: 0, contact: 0 });
export const costPer = (t: Pick<Totals, 'spend' | 'enquiries'>) => (t.enquiries > 0 ? t.spend / t.enquiries : null);

export type AdRow = Totals & { label: string; platform: Platform; sub?: string };

export function summariseAds(subs: Sub[], spend: SpendRow[], visits: AdVisit[], r: Range) {
  const inSpend = spend.filter((x) => x.date >= r.from && x.date <= r.to);
  const paid = subs.filter((s) => inRange(s, r) && s.utm && platformOf(s.utm.source, s.utm.medium));
  const allEnq = subs.filter((s) => inRange(s, r));

  const total = zero();
  const byPlatform: Record<Platform, Totals> = { meta: zero(), pinterest: zero() };
  const campaigns = new Map<string, AdRow>();
  const ads = new Map<string, AdRow>();
  const pages = new Map<string, { label: string; meta: number; pinterest: number }>();

  const row = (m: Map<string, AdRow>, k: string, label: string, platform: Platform, sub?: string) => {
    let x = m.get(k);
    if (!x) m.set(k, (x = { ...zero(), label, platform, sub }));
    if (sub && !x.sub) x.sub = sub;
    return x;
  };
  const add = (t: Totals, f: Partial<Totals>) => { for (const k of Object.keys(f) as (keyof Totals)[]) t[k] += f[k] ?? 0; };
  const campKey = (p: Platform, c: string) => `${p}|${key(c || '(no campaign)')}`;
  // Pinterest ads are matched on ad id; Meta ads on ad name
  const adKey = (p: Platform, c: string, id: string) => `${p}|${key(c)}|${key(id)}`;

  for (const x of inSpend) {
    const f = { spend: x.spend, clicks: x.clicks, impressions: x.impressions };
    add(total, f); add(byPlatform[x.platform], f);
    add(row(campaigns, campKey(x.platform, x.campaign), x.campaign || '(no campaign)', x.platform), f);
    const id = x.platform === 'pinterest' ? x.adId || x.adName : x.adName;
    add(row(ads, adKey(x.platform, x.campaign, id), x.adName || x.adId || '(unnamed ad)', x.platform, x.campaign), f);
  }

  for (const v of visits) {
    const p = platformOf(v.source, v.medium);
    if (!p) continue;
    const f = { visits: v.sessions };
    add(total, f); add(byPlatform[p], f);
    add(row(campaigns, campKey(p, clean(v.campaign)), clean(v.campaign) || '(no campaign)', p), f);
    const ad = clean(v.content);
    if (ad) add(row(ads, adKey(p, clean(v.campaign), ad), ad, p, clean(v.campaign)), f);
  }

  for (const s of paid) {
    const u = s.utm!;
    const p = platformOf(u.source, u.medium)!;
    const f = { enquiries: 1, sample: s.form === 'Sample request' ? 1 : 0, contact: s.form === 'Contact' ? 1 : 0 };
    add(total, f); add(byPlatform[p], f);
    add(row(campaigns, campKey(p, clean(u.campaign)), clean(u.campaign) || '(no campaign)', p), f);
    const ad = clean(u.content);
    if (ad) add(row(ads, adKey(p, clean(u.campaign), ad), ad, p, clean(u.campaign)), f);
    const lp = u.landing || 'Not recorded';
    const pg = pages.get(lp) ?? { label: lp, meta: 0, pinterest: 0 };
    pg[p]++; pages.set(lp, pg);
  }

  // Pinterest spend rows are labelled by ad name, enquiries/visits by ad id: use the readable name once both agree on the id.
  const names = new Map(inSpend.filter((x) => x.platform === 'pinterest' && x.adId).map((x) => [key(x.adId), x.adName]));
  for (const a of ads.values()) if (a.platform === 'pinterest' && names.has(key(a.label)) && names.get(key(a.label))) { a.sub = `${a.sub ?? ''}${a.sub ? ' · ' : ''}ad ${a.label}`; a.label = names.get(key(a.label))!; }

  const sortRows = (m: Map<string, AdRow>) => [...m.values()].sort((a, b) => b.spend - a.spend || b.enquiries - a.enquiries || b.visits - a.visits);
  return {
    total, byPlatform,
    campaigns: sortRows(campaigns), ads: sortRows(ads),
    pages: [...pages.values()].sort((a, b) => b.meta + b.pinterest - (a.meta + a.pinterest) || a.label.localeCompare(b.label)),
    allEnquiries: allEnq.length,
    untracked: allEnq.length - paid.length,
    hasSpend: inSpend.length > 0,
  };
}
export type AdSummary = ReturnType<typeof summariseAds>;

export type TrendRow = { key: string; spend: number; estimate: number; tagged: number };

/**
 * Spend, Google Analytics paid-social enquiries (an estimate that works without campaign tags) and tagged enquiries,
 * grouped by day (ranges up to 31 days) or calendar month.
 */
export function trendRows(subs: Sub[], spend: SpendRow[], gaByDay: Record<string, number>, r: Range) {
  const unit: 'day' | 'month' = daysBetween(r.from, r.to) <= 31 ? 'day' : 'month';
  const k = (d: string) => (unit === 'day' ? d : d.slice(0, 7));
  const m = new Map<string, TrendRow>();
  const get = (key: string) => { let x = m.get(key); if (!x) m.set(key, (x = { key, spend: 0, estimate: 0, tagged: 0 })); return x; };
  for (const x of spend) if (x.date >= r.from && x.date <= r.to) get(k(x.date)).spend += x.spend;
  for (const [d, n] of Object.entries(gaByDay)) if (d >= r.from && d <= r.to) get(k(d)).estimate += n;
  for (const s of subs) if (inRange(s, r) && s.utm && platformOf(s.utm.source, s.utm.medium)) get(k(dayKey(s.t))).tagged++;
  if (unit === 'day') for (let i = 0; i < daysBetween(r.from, r.to); i++) get(shiftDay(r.from, i));
  return { unit, rows: [...m.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}
