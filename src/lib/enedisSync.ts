export type EnedisGatewayProvider = 'conso_api' | 'myelectricaldata';

export interface EnedisGatewayConfig {
  provider: EnedisGatewayProvider;
  prm: string;
  token: string;
  lastSyncAt?: string | null;
}

export interface EnedisDailyPoint {
  date: string;
  kwh: number;
}

export interface EnedisDailyResponse {
  provider: EnedisGatewayProvider;
  prm: string;
  startDate: string;
  endDate: string;
  points: EnedisDailyPoint[];
  unitDetected: 'Wh' | 'kWh';
}

const STORAGE_ENEDIS_CFG = 'pac_cockpit_enedis_cfg_v1';

export const DEFAULT_ENEDIS_CONFIG: EnedisGatewayConfig = {
  provider: 'conso_api',
  prm: '',
  token: '',
  lastSyncAt: null,
};

export function loadEnedisConfig(): EnedisGatewayConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_ENEDIS_CFG);
    if (!raw) return { ...DEFAULT_ENEDIS_CONFIG };
    const parsed = JSON.parse(raw) as Partial<EnedisGatewayConfig>;
    return {
      provider: parsed.provider === 'myelectricaldata' ? 'myelectricaldata' : 'conso_api',
      prm: typeof parsed.prm === 'string' ? parsed.prm : '',
      token: typeof parsed.token === 'string' ? parsed.token : '',
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
    };
  } catch {
    return { ...DEFAULT_ENEDIS_CONFIG };
  }
}

export function saveEnedisConfig(cfg: EnedisGatewayConfig): void {
  try {
    window.localStorage.setItem(
      STORAGE_ENEDIS_CFG,
      JSON.stringify({
        provider: cfg.provider === 'myelectricaldata' ? 'myelectricaldata' : 'conso_api',
        prm: cfg.prm.replace(/\s+/g, ''),
        token: cfg.token.trim(),
        lastSyncAt: cfg.lastSyncAt ?? null,
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function isEnedisConfigured(cfg: EnedisGatewayConfig | null | undefined): boolean {
  if (!cfg) return false;
  const cleanPrm = cfg.prm.replace(/\s+/g, '');
  return /^\d{14}$/.test(cleanPrm) && cfg.token.trim().length > 0;
}

export function computeEdfTtcFromKwh(kwh: number, pe: number, abo: number): number {
  const safePe = Number.isFinite(pe) && pe > 0 ? pe : 0.1835;
  const safeAbo = Number.isFinite(abo) && abo >= 0 ? abo : 0.96;
  return Math.round((kwh * safePe + safeAbo) * 100) / 100;
}

export async function fetchEnedisDaily(params: {
  provider: EnedisGatewayProvider;
  prm: string;
  token: string;
  startDate: string;
  endDate: string;
}): Promise<EnedisDailyResponse> {
  const res = await fetch('/api/enedis/daily', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: params.provider,
      prm: params.prm.replace(/\s+/g, ''),
      token: params.token.trim(),
      startDate: params.startDate,
      endDate: params.endDate,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as EnedisDailyResponse & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Erreur Enedis (HTTP ${res.status}).`);
  }
  return payload;
}
