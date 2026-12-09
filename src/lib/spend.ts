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
  const out: SpendRow[] = [];
  for (const r of values ?? []) {
    const platform = String(r[1] ?? '').trim().toLowerCase();
    if (platform !== 'meta' && platform !== 'pinterest') continue;
    const date = parseSheetDate(r[0]);
    if (!date) continue;
    out.push({
      date, platform,
      campaign: String(r[2] ?? '').trim(), adSet: String(r[3] ?? '').trim(), adName: String(r[4] ?? '').trim(), adId: String(r[5] ?? '').trim(),
      spend: num(r[6]), impressions: num(r[7]), clicks: num(r[8]),
    });
  }
  return out;
}

export const spendConfigured = (env: Env) => !!env.DEMO_DATA || !!(env.SPEND_SHEET_ID && env.GA4_SERVICE_ACCOUNT_JSON);

let cache: { at: number; rows: SpendRow[] } | null = null;

export async function loadSpend(env: Env): Promise<SpendRow[]> {
  if (cache && Date.now() - cache.at < 300_000) return cache.rows;
  let rows: SpendRow[];
  if (env.DEMO_DATA) rows = demoSpend();
  else {
    const sa = parseServiceAccount(env.GA4_SERVICE_ACCOUNT_JSON!);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.SPEND_SHEET_ID!)}/values/${encodeURIComponent('Spend!A2:I5000')}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(sa)}` } });
    if (!res.ok) throw new Error(`Sheets ${res.status}`);
    rows = parseSpendRows(((await res.json()) as any).values ?? []);
  }
  cache = { at: Date.now(), rows };
  return rows;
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
