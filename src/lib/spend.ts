// Ad spend, read from a Google Sheet that the studio owns and updates (Spend tab, columns A to I).
import { accessToken, parseServiceAccount } from './ga4';
import { dayKey, shiftDay } from './aggregate';
import type { Env } from './env';

export type Platform = 'meta' | 'pinterest';
export type SpendRow = { date: string; platform: Platform; campaign: string; adSet: string; adName: string; adId: string; spend: number; impressions: number; clicks: number };

const num = (v: unknown) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Sheet date -> YYYY-MM-DD. Accepts 2026-12-01, 1/12/2026 (day first, as in Australia) and spreadsheet serial numbers. */
export function parseSheetDate(v: unknown): string | null {
  if (typeof v === 'number' && v > 30000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 86400e3).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** Sheet rows (without the header row) -> spend rows. Rows with another platform (such as the example row) or no valid date are ignored. */
export function parseSpendRows(values: unknown[][]): SpendRow[] {
  return parseSpendSheet(values).rows;
}

/** Same as parseSpendRows, plus plain-English warnings about rows that look wrong (unreadable dates, future dates, unknown platforms). */
export function parseSpendSheet(values: unknown[][], todayKey = dayKey(Date.now())): { rows: SpendRow[]; warnings: string[] } {
  const out: SpendRow[] = [];
  let badDate = 0, future = 0, badPlatform = 0;
  const examples: string[] = [];
  for (const [i, r] of (values ?? []).entries()) {
    if (!r || r.every((c) => c === '' || c == null)) continue;
    const platform = String(r[1] ?? '').trim().toLowerCase();
    if (platform !== 'meta' && platform !== 'pinterest') { if (platform && platform !== 'example') badPlatform++; continue; }
    const date = parseSheetDate(r[0]);
    if (!date) { badDate++; if (examples.length < 3) examples.push(`row ${i + 2}`); continue; }
    if (date > todayKey) { future++; if (examples.length < 3) examples.push(`row ${i + 2}`); continue; }
    out.push({
      date, platform,
      campaign: String(r[2] ?? '').trim(), adSet: String(r[3] ?? '').trim(), adName: String(r[4] ?? '').trim(), adId: String(r[5] ?? '').trim(),
      spend: num(r[6]), impressions: num(r[7]), clicks: num(r[8]),
    });
  }
  const warnings: string[] = [];
  const where = examples.length ? ` (for example ${examples.join(', ')})` : '';
  if (badDate) warnings.push(`${badDate} spend ${badDate === 1 ? 'row has' : 'rows have'} a date that could not be read and ${badDate === 1 ? 'was' : 'were'} left out${where}. Use YYYY-MM-DD or DD/MM/YYYY.`);
  if (future) warnings.push(`${future} spend ${future === 1 ? 'row is' : 'rows are'} dated in the future and ${future === 1 ? 'was' : 'were'} left out${where}. This usually means day and month were swapped when pasting; check the sheet's locale is Australia.`);
  if (badPlatform) warnings.push(`${badPlatform} spend ${badPlatform === 1 ? 'row has' : 'rows have'} a platform other than meta or pinterest and ${badPlatform === 1 ? 'was' : 'were'} left out.`);
  return { rows: out, warnings };
}

export const spendConfigured = (env: Env) => !!env.DEMO_DATA || !!(env.SPEND_SHEET_ID && env.GA4_SERVICE_ACCOUNT_JSON);

let cache: { at: number; rows: SpendRow[]; warnings: string[] } | null = null;

export async function loadSpend(env: Env): Promise<{ rows: SpendRow[]; warnings: string[] }> {
  if (cache && Date.now() - cache.at < 300_000) return cache;
  let rows: SpendRow[]; let warnings: string[] = [];
  if (env.DEMO_DATA) rows = demoSpend();
  else {
    const sa = parseServiceAccount(env.GA4_SERVICE_ACCOUNT_JSON!);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.SPEND_SHEET_ID!)}/values/${encodeURIComponent('Spend!A2:I5000')}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(sa)}` } });
    if (!res.ok) throw new Error(`Sheets ${res.status}`);
    ({ rows, warnings } = parseSpendSheet(((await res.json()) as any).values ?? []));
  }
  cache = { at: Date.now(), rows, warnings };
  return cache;
}

function demoSpend(): SpendRow[] {
  const t = dayKey(Date.now());
  const out: SpendRow[] = [];
  for (let i = 0; i < 120; i++) {
    const date = shiftDay(t, -i);
    out.push(
      { date, platform: 'meta', campaign: 'Demo Architects campaign', adSet: 'Architects', adName: 'Architects Ad A', adId: '', spend: 14, impressions: 1500, clicks: 30 },
      { date, platform: 'meta', campaign: 'Demo Architects campaign', adSet: 'Architects', adName: 'Architects Ad B', adId: '', spend: 8, impressions: 900, clicks: 16 },
      { date, platform: 'pinterest', campaign: 'Demo Interior board', adSet: 'Interior', adName: 'Interior pin', adId: '1234567890', spend: 10, impressions: 2200, clicks: 20 },
    );
  }
  return out;
}
