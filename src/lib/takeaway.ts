// Plain-English summaries, built from rules so they are always consistent with the numbers on the page.
import { fmtNum, fmtPct, fmtDate } from './range';
import type { Forms, TrafficData, EnquiryData, AdsData } from './reports';
import { costPer } from './advertising';

const change = (a: number, b: number | null | undefined, noun: string, prevLabel: string) => {
  if (b === null || b === undefined) return '';
  if (b === 0) return a === 0 ? ` That is the same as ${prevLabel}.` : ` There were none in ${prevLabel}.`;
  const p = ((a - b) / b) * 100;
  if (Math.abs(p) < 1) return ` That is about the same as ${prevLabel} (${fmtNum(b)}).`;
  return ` That is ${Math.abs(Math.round(p))}% ${p > 0 ? 'higher' : 'lower'} than ${prevLabel} (${fmtNum(b)} ${noun}).`;
};
const plural = (n: number, w: string) => `${fmtNum(n)} ${w}${n === 1 ? '' : 's'}`;

export function formsTakeaway(f: Forms): string[] {
  const { cur, prev, prevRange } = f;
  const pl = `${fmtDate(prevRange.from)} – ${fmtDate(prevRange.to)}`;
  if (cur.total === 0) return ['No form submissions were received in this period.'];
  const out = [
    `Glosswood received ${plural(cur.total, 'form submission')}: ${plural(cur.sample, 'sample request')} and ${fmtNum(cur.contact)} contact ${cur.contact === 1 ? 'enquiry' : 'enquiries'}.` +
      change(cur.total, prev?.total, 'submissions', pl),
  ];
  const top = cur.states[0];
  if (top) out.push(`${top.label} sent the most (${fmtNum(top.n)} of ${fmtNum(cur.total)}).`);
  const p = cur.products[0];
  if (p) out.push(`The most requested product was ${p.label} (${fmtNum(p.n)} sample requests).`);
  return out;
}

export function trafficTakeaway(d: TrafficData): string[] {
  const { cur, prev, prevRange } = d;
  const pl = `${fmtDate(prevRange.from)} – ${fmtDate(prevRange.to)}`;
  if (cur.sessions === 0) return ['No website visits were recorded in this period.'];
  const out = [
    `The website had ${plural(cur.sessions, 'visit')} (sessions) from ${plural(cur.users, 'visitor')}.` + change(cur.sessions, prev?.sessions, 'sessions', pl),
  ];
  const ch = cur.channels[0];
  if (ch) out.push(`${ch.label} brought the most traffic: ${fmtPct(ch.n / cur.sessions)} of visits.`);
  const pg = cur.pages[0];
  if (pg) out.push(`The most viewed page was ${pg.path} (${fmtNum(pg.views)} views).`);
  return out;
}

export const enquiryRate = (n: number, sessions: number) => (sessions > 0 ? n / sessions : 0);

export function enquiryTakeaway(d: EnquiryData): string[] {
  const { forms, sessions, prevSessions, ga, channels } = d;
  const total = forms.cur.total;
  if (sessions === 0) return ['No website visits were recorded in this period, so a conversion rate can not be worked out.'];
  const rate = enquiryRate(total, sessions);
  let line = `${plural(total, 'form submission')} from ${plural(sessions, 'visit')} is a conversion rate of ${fmtPct(rate)}.`;
  if (forms.prev && prevSessions) {
    const pr = enquiryRate(forms.prev.total, prevSessions);
    const diff = (rate - pr) * 100;
    line += Math.abs(diff) < 0.05 ? ' That is about the same as the previous period.' : ` The previous period was ${fmtPct(pr)}, so the rate is ${diff > 0 ? 'up' : 'down'} ${Math.abs(diff).toFixed(1)} percentage points.`;
  }
  const out = [line];
  const best = channels.filter((c) => c.sample + c.contact > 0)[0];
  if (best) out.push(`${best.channel} produced the most enquiries in Google Analytics (${fmtNum(best.sample)} sample requests, ${fmtNum(best.contact)} contact enquiries).`);
  const gaTotal = ga.sample + ga.contact;
  const gap = total === 0 ? 0 : Math.abs(gaTotal - total) / total;
  if (gap > 0.15) out.push(`Webflow (${fmtNum(total)}) and Google Analytics (${fmtNum(gaTotal)}) differ by more than usual; see "Why the counts can differ" below.`);
  return out;
}

export const fmtMoney = (n: number) => '$' + n.toLocaleString('en-AU', { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 });

export function adsTakeaway(d: AdsData): string[] {
  const { cur, prev } = d;
  const t = cur.total;
  if (t.spend === 0 && t.visits === 0 && t.enquiries === 0) return ['No paid advertising spend, visits or enquiries were recorded in this period.'];
  const out: string[] = [];
  const est = d.estimate;
  const useEst = est !== null && est > t.enquiries;
  if (d.spendOk && t.spend > 0 && useEst) {
    let line = `Meta and Pinterest advertising cost ${fmtMoney(t.spend)}, which brought ${plural(t.clicks, 'click')}, ${plural(t.visits, 'website visit')} and about ${fmtNum(est!)} ${est === 1 ? 'enquiry' : 'enquiries'} (Google Analytics count of paid social). That is about ${fmtMoney(t.spend / est!)} per enquiry.`;
    const pe = d.prevEstimate && prev && prev.total.spend > 0 ? prev.total.spend / d.prevEstimate : null;
    if (pe !== null && pe > 0 && Math.abs(t.spend / est! - pe) / pe >= 0.01) line += ` The previous period was about ${fmtMoney(pe)}, so cost per enquiry is ${t.spend / est! < pe ? 'down' : 'up'} ${Math.abs(Math.round(((t.spend / est! - pe) / pe) * 100))}%.`;
    out.push(line);
    out.push(`${fmtNum(t.enquiries)} of these ${est === 1 ? 'enquiry has' : 'enquiries have'} been traced to a specific ad. Tracing only began when campaign tags were added to the forms, so earlier enquiries show in the total but not by ad.`);
  } else if (d.spendOk && t.spend > 0) {
    const cpe = costPer(t);
    let line = `Meta and Pinterest advertising cost ${fmtMoney(t.spend)}, which brought ${plural(t.clicks, 'click')}, ${plural(t.visits, 'website visit')} and ${plural(t.enquiries, 'enquiry').replace('enquirys', 'enquiries')}.`;
    if (cpe !== null) line += ` That is ${fmtMoney(cpe)} per enquiry.`;
    const pc = prev && prev.total.spend > 0 ? costPer(prev.total) : null;
    if (cpe !== null && pc !== null && pc > 0 && Math.abs(cpe - pc) / pc >= 0.01) line += ` The previous period was ${fmtMoney(pc)}, so cost per enquiry is ${cpe < pc ? 'down' : 'up'} ${Math.abs(Math.round(((cpe - pc) / pc) * 100))}%.`;
    out.push(line);
  } else if (!d.spendOk) {
    out.push(`Ad spend is not connected, so costs can not be shown. Paid visits (${fmtNum(t.visits)}) and enquiries (${fmtNum(t.enquiries)}) are shown below.`);
  } else {
    out.push(`No ad spend is recorded for this period. Paid visits (${fmtNum(t.visits)}) and enquiries (${fmtNum(t.enquiries)}) are shown below.`);
  }
  const m = cur.byPlatform.meta, p = cur.byPlatform.pinterest;
  if (m.enquiries + p.enquiries > 0) {
    const [top, name] = m.enquiries >= p.enquiries ? [m, 'Meta'] : [p, 'Pinterest'];
    out.push(`${name} produced the most enquiries (${fmtNum(top.enquiries)} of ${fmtNum(m.enquiries + p.enquiries)}).`);
  }
  const best = cur.ads.filter((a) => a.enquiries > 0).sort((a, b) => b.enquiries - a.enquiries)[0];
  if (best) out.push(`The best performing ad was “${best.label}” (${best.platform === 'meta' ? 'Meta' : 'Pinterest'}) with ${plural(best.enquiries, 'enquiry').replace('enquirys', 'enquiries')}.`);
  if (cur.allEnquiries > 0) out.push(`${fmtNum(cur.untracked)} of ${fmtNum(cur.allEnquiries)} enquiries did not come from a tagged Meta or Pinterest ad (organic, search, direct, or before tracking began).`);
  return out;
}
