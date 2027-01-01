import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  CurvePoint,
  DayZoneArchive,
  EcodanState,
  SystemVersionInfo,
  TariffConfig,
  UpdateCheckResult,
} from './src/shared/types.ts';
import {
  computeCurrentPrice,
  createInitialEcodanState,
  recalculateHistoryCosts,
  stepSimulation,
} from './server/ecodanEngine.ts';
import {
  connectMelcloudAccount,
  fetchMelcloudDayArchive,
  fetchMelcloudMultiDayHistory,
  recomputeAuthZoneStats,
  refreshMelcloudState,
  type MelcloudSessionAuth,
  type MelcloudUnitMeta,
} from './server/melcloudProxy.ts';
import {
  buildSimulationDayArchive,
  buildSimulationZoneStats,
} from './server/zoneStatsEngine.ts';
import {
  fetchEnedisDailyConsumption,
  type EnedisGatewayProvider,
} from './server/enedisProxy.ts';

dotenv.config();

const execFileAsync = promisify(execFile);
const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]{1,64}\/[a-zA-Z0-9_.-]{1,64}$/;

function readAppPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return raw.version ?? '1.1.0';
  } catch {
    return '1.1.0';
  }
}

let cachedModDate: { label: string; computedAtMs: number } | null = null;
function readLastModifiedDateLabel(): string {
  const now = Date.now();
  if (cachedModDate && now - cachedModDate.computedAtMs < 60_000) {
    return cachedModDate.label;
  }
  const cwd = process.cwd();
  let maxMtimeMs = 0;
  const walk = (target: string, depth: number) => {
    if (depth > 4) return;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const base = path.basename(target);
      if (base === 'node_modules' || base === 'dist' || base === '.git' || base === 'public') return;
      try {
        for (const entry of fs.readdirSync(target)) {
          walk(path.join(target, entry), depth + 1);
        }
      } catch {
        // ignore
      }
    } else if (stat.isFile()) {
      if (stat.mtimeMs > maxMtimeMs) maxMtimeMs = stat.mtimeMs;
    }
  };
  for (const rel of ['src', 'server', 'server.ts', 'index.html', 'package.json']) {
    walk(path.join(cwd, rel), 0);
  }
  const date = maxMtimeMs > 0 ? new Date(maxMtimeMs) : new Date();
  const formatted = new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  }).format(date);
  cachedModDate = { label: formatted, computedAtMs: now };
  return formatted;
}

function formatDisplayVersion(rawVer: string): string {
  const clean = rawVer.replace(/^[vV]/, '').trim();
  const parts = clean.split('.');
  if (parts.length >= 2 && parts[2] === '0') {
    return `V${parts[0]}.${parts[1]}`;
  }
  return `V${clean}`;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^[vV]/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^[vV]/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function detectLocalGitInfo(): Promise<{
  gitAvailable: boolean;
  hasGitRemote: boolean;
  repoSlug: string | null;
}> {
  const gitDir = path.resolve(process.cwd(), '.git');
  if (!fs.existsSync(gitDir)) {
    return { gitAvailable: false, hasGitRemote: false, repoSlug: null };
  }
  try {
    const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], {
      cwd: process.cwd(),
      timeout: 3_000,
    });
    const remoteUrl = stdout.trim();
    const ghMatch = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    const repoSlug = ghMatch?.[1] && REPO_SLUG_REGEX.test(ghMatch[1]) ? ghMatch[1] : null;
    return { gitAvailable: true, hasGitRemote: remoteUrl.length > 0, repoSlug };
  } catch {
    return { gitAvailable: true, hasGitRemote: false, repoSlug: null };
  }
}

interface WorkspaceSession {
  id: string;
  state: EcodanState;
  melcloudAuth: MelcloudSessionAuth | null;
  lastAccessMs: number;
  shareKey?: string;
}

const sessions = new Map<string, WorkspaceSession>();
const activeShares = new Map<string, string>(); // shareKey -> sessionId
const DEFAULT_SESSION_ID = 'default-workspace';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSION_TOKEN_REGEX = /^[a-f0-9]{64}$/;
const SHARE_KEY_REGEX = /^[a-f0-9]{32}$/;

// In-memory rate limiter for /api/melcloud/connect
const connectAttempts = new Map<string, { count: number; resetAtMs: number }>();
const CONNECT_WINDOW_MS = 15 * 60 * 1000;
const CONNECT_MAX_ATTEMPTS = 10;

// Separate in-memory rate limiter for /api/enedis/daily (higher limit for morning checks)
const enedisAttempts = new Map<string, { count: number; resetAtMs: number }>();
const ENEDIS_MAX_ATTEMPTS = 40;

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (id !== DEFAULT_SESSION_ID && now - session.lastAccessMs > SESSION_TTL_MS) {
      if (session.shareKey) {
        activeShares.delete(session.shareKey);
      }
      sessions.delete(id);
    }
  }
  for (const [ip, entry] of connectAttempts.entries()) {
    if (now > entry.resetAtMs) {
      connectAttempts.delete(ip);
    }
  }
  for (const [ip, entry] of enedisAttempts.entries()) {
    if (now > entry.resetAtMs) {
      enedisAttempts.delete(ip);
    }
  }
}

function extractShareKey(req: Request): string | null {
  const headerVal = req.headers['x-share-key'];
  if (typeof headerVal === 'string' && headerVal.trim().length > 0) {
    return headerVal.trim();
  }
  const queryVal = req.query.shareKey;
  if (typeof queryVal === 'string' && queryVal.trim().length > 0) {
    return queryVal.trim();
  }
  return null;
}

function getOrCreateSession(req: Request): WorkspaceSession {
  cleanupExpiredSessions();
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

  // Only accept cryptographically random 256-bit hex tokens for isolated MELCloud sessions
  const isValidToken = SESSION_TOKEN_REGEX.test(bearerToken) && sessions.has(bearerToken);
  const key = isValidToken ? bearerToken : DEFAULT_SESSION_ID;

  let session = sessions.get(key);
  if (!session) {
    session = {
      id: key,
      state: createInitialEcodanState(),
      melcloudAuth: null,
      lastAccessMs: Date.now(),
    };
    sessions.set(key, session);
  }
  session.lastAccessMs = Date.now();
  return session;
}

function resolveReadSession(
  req: Request
): { session: WorkspaceSession; isShared: boolean } | { errorStatus: 403; errorMessage: string } {
  cleanupExpiredSessions();
  const rawShareKey = extractShareKey(req);
  if (rawShareKey !== null) {
    if (!SHARE_KEY_REGEX.test(rawShareKey)) {
      return { errorStatus: 403, errorMessage: 'Lien de partage invalide.' };
    }
    const targetSessionId = activeShares.get(rawShareKey);
    const targetSession = targetSessionId ? sessions.get(targetSessionId) : undefined;
    if (!targetSession || targetSession.shareKey !== rawShareKey) {
      return { errorStatus: 403, errorMessage: 'Lien de partage expiré ou révoqué.' };
    }
    targetSession.lastAccessMs = Date.now();
    return { session: targetSession, isShared: true };
  }
  return { session: getOrCreateSession(req), isShared: false };
}

function redactStateForShare(state: EcodanState): EcodanState {
  return {
    ...state,
    readOnlyMode: true,
    connection: {
      ...state.connection,
      accountLabel:
        state.connection.source === 'simulation'
          ? 'Aperçu partagé (Simulation)'
          : 'Accès partagé lecture seule (MELCloud)',
    },
  };
}

function checkConnectRateLimit(req: Request): boolean {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = connectAttempts.get(ip);
  if (!entry || now > entry.resetAtMs) {
    connectAttempts.set(ip, { count: 1, resetAtMs: now + CONNECT_WINDOW_MS });
    return true;
  }
  if (entry.count >= CONNECT_MAX_ATTEMPTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function checkEnedisRateLimit(req: Request): boolean {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = enedisAttempts.get(ip);
  if (!entry || now > entry.resetAtMs) {
    enedisAttempts.set(ip, { count: 1, resetAtMs: now + CONNECT_WINDOW_MS });
    return true;
  }
  if (entry.count >= ENEDIS_MAX_ATTEMPTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function mergeSnapshotIntoState(
  state: EcodanState,
  snapshot: Partial<EcodanState>,
  unitMeta?: MelcloudUnitMeta
): void {
  if (unitMeta) {
    if (typeof unitMeta.flowTempEstimated === 'boolean') {
      state.connection.flowTempEstimated = unitMeta.flowTempEstimated;
    }
    if (unitMeta.internalTempSource) {
      state.connection.internalTempSource = unitMeta.internalTempSource;
    }
    if (unitMeta.roomTempResolution) {
      state.connection.roomTempResolution = unitMeta.roomTempResolution;
    }
  }
  if (typeof snapshot.power === 'boolean') state.power = snapshot.power;
  if (typeof snapshot.holidayMode === 'boolean') state.holidayMode = snapshot.holidayMode;
  if (snapshot.operationMode) state.operationMode = snapshot.operationMode;
  if (snapshot.zone1) {
    state.zone1 = {
      ...state.zone1,
      roomTemp: snapshot.zone1.roomTemp,
      targetRoomTemp: snapshot.zone1.targetRoomTemp,
      flowTemp: snapshot.zone1.flowTemp,
      targetFlowTemp: snapshot.zone1.targetFlowTemp,
      returnTemp: snapshot.zone1.returnTemp,
      controlMode: snapshot.zone1.controlMode,
      activeHeating: snapshot.zone1.activeHeating,
      heatingReason: snapshot.zone1.heatingReason,
    };
  }
  if (snapshot.zone2) {
    state.zone2 = {
      ...state.zone2,
      enabled: snapshot.zone2.enabled,
      roomTemp: snapshot.zone2.roomTemp,
      targetRoomTemp: snapshot.zone2.targetRoomTemp,
      flowTemp: snapshot.zone2.flowTemp,
      targetFlowTemp: snapshot.zone2.targetFlowTemp,
      returnTemp: snapshot.zone2.returnTemp,
      controlMode: snapshot.zone2.controlMode,
      activeHeating: snapshot.zone2.activeHeating,
      heatingReason: snapshot.zone2.heatingReason,
    };
  }
  if (snapshot.dhw) {
    state.dhw = {
      ...state.dhw,
      tankTemp: snapshot.dhw.tankTemp,
      targetTankTemp: snapshot.dhw.targetTankTemp,
      mode: snapshot.dhw.mode,
      forcedBoost: snapshot.dhw.forcedBoost,
      tankVolumeLiters: snapshot.dhw.tankVolumeLiters,
    };
  }
  if (snapshot.wifi) state.wifi = snapshot.wifi;
  if (snapshot.errorLog) state.errorLog = snapshot.errorLog;
  if (snapshot.mirrorHistory) state.mirrorHistory = snapshot.mirrorHistory;
  if (snapshot.zoneStats) state.zoneStats = snapshot.zoneStats;
  if (snapshot.yesterdayZoneStats) state.yesterdayZoneStats = snapshot.yesterdayZoneStats;
  if (snapshot.summerEcsDays) state.summerEcsDays = snapshot.summerEcsDays;

  const hasFreshEnergy = Boolean(snapshot.hourlyHistory || snapshot.dailyHistory);
  if (snapshot.hourlyHistory) state.hourlyHistory = snapshot.hourlyHistory;
  if (snapshot.yesterdayHourlyHistory) state.yesterdayHourlyHistory = snapshot.yesterdayHourlyHistory;
  if (snapshot.dailyHistory) state.dailyHistory = snapshot.dailyHistory;
  if (snapshot.monthlyHistory) state.monthlyHistory = snapshot.monthlyHistory;

  if (snapshot.telemetry) {
    const isRunning = state.operationMode !== 'off' && state.operationMode !== 'idle';
    state.telemetry = {
      ...state.telemetry,
      outdoorTemp: snapshot.telemetry.outdoorTemp,
      deltaTK: snapshot.telemetry.deltaTK,
      defrostActive: snapshot.telemetry.defrostActive,
      flashInjectionActive: snapshot.telemetry.flashInjectionActive,
      compressorFreqHz: isRunning ? snapshot.telemetry.compressorFreqHz : 0,
      compressorModulationPct: isRunning ? snapshot.telemetry.compressorModulationPct : 0,
      primaryFlowLpm: isRunning ? snapshot.telemetry.primaryFlowLpm : 0,
      electricalPowerW: hasFreshEnergy
        ? snapshot.telemetry.electricalPowerW
        : isRunning
        ? state.telemetry.electricalPowerW > 50
          ? state.telemetry.electricalPowerW
          : snapshot.telemetry.electricalPowerW
        : state.power
        ? 35
        : 8,
      thermalPowerW: hasFreshEnergy
        ? snapshot.telemetry.thermalPowerW
        : isRunning
        ? state.telemetry.thermalPowerW > 0
          ? state.telemetry.thermalPowerW
          : snapshot.telemetry.thermalPowerW
        : 0,
      instantCop: hasFreshEnergy
        ? snapshot.telemetry.instantCop
        : isRunning
        ? state.telemetry.instantCop > 0
          ? state.telemetry.instantCop
          : snapshot.telemetry.instantCop
        : 0,
      seasonalCop: hasFreshEnergy
        ? snapshot.telemetry.seasonalCop
        : state.telemetry.seasonalCop,
      dailyElecKwh: hasFreshEnergy
        ? snapshot.telemetry.dailyElecKwh
        : state.telemetry.dailyElecKwh,
      dailyThermalKwh: hasFreshEnergy
        ? snapshot.telemetry.dailyThermalKwh
        : state.telemetry.dailyThermalKwh,
      dailyFreeAirKwh: hasFreshEnergy
        ? snapshot.telemetry.dailyFreeAirKwh
        : state.telemetry.dailyFreeAirKwh,
      waterPressureBar:
        snapshot.telemetry.waterPressureBar !== undefined
          ? snapshot.telemetry.waterPressureBar
          : state.telemetry.waterPressureBar,
      circulatorActive:
        snapshot.telemetry.circulatorActive !== undefined
          ? snapshot.telemetry.circulatorActive
          : isRunning,
    };
  }

  if (snapshot.zone1 || snapshot.zone2) {
    const z1r = state.zone1.roomTemp;
    const z2r = state.zone2.roomTemp;
    const hasTenth =
      Math.abs(z1r * 2 - Math.round(z1r * 2)) > 0.05 ||
      Math.abs(z2r * 2 - Math.round(z2r * 2)) > 0.05;
    if (hasTenth) {
      state.connection.roomTempResolution = 0.1;
    }
  }

  const now = new Date();
  const parisHourNow = Number(
    now.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false })
  ) % 24;
  const priceInfo = computeCurrentPrice(state.tariff, parisHourNow);
  state.tariff.currentIsOffPeak = priceInfo.isOffPeak;
  state.tariff.currentPriceEurPerKwh = priceInfo.price;

  if (snapshot.realtimeSeries && snapshot.realtimeSeries.length > 0) {
    state.realtimeSeries = snapshot.realtimeSeries.map((pt) => {
      const h =
        Number(
          new Date(pt.timestamp).toLocaleString('fr-FR', {
            timeZone: 'Europe/Paris',
            hour: '2-digit',
            hour12: false,
          })
        ) % 24;
      const ptPrice = computeCurrentPrice(state.tariff, Number.isFinite(h) ? h : parisHourNow);
      return {
        ...pt,
        isOffPeak: ptPrice.isOffPeak,
        costPerHour: Math.round(pt.electricalKw * ptPrice.price * 100) / 100,
      };
    });
  } else {
    const elecKw = Math.round((state.telemetry.electricalPowerW / 1000) * 100) / 100;
    const thermalKw = Math.round((state.telemetry.thermalPowerW / 1000) * 100) / 100;
    const nextSample = {
      timestamp: now.toISOString(),
      label: now.toLocaleTimeString('fr-FR', {
        timeZone: 'Europe/Paris',
        hour: '2-digit',
        minute: '2-digit',
      }),
      electricalKw: elecKw,
      thermalKw,
      cop: state.telemetry.instantCop,
      outdoorTemp: state.telemetry.outdoorTemp,
      flowTemp: state.zone1.flowTemp,
      returnTemp: state.zone1.returnTemp,
      isOffPeak: priceInfo.isOffPeak,
      costPerHour: Math.round(elecKw * priceInfo.price * 100) / 100,
    };
    state.realtimeSeries = [...state.realtimeSeries.slice(-35), nextSample];
  }

  recalculateHistoryCosts(state);
  if (snapshot.telemetry && !snapshot.hourlyHistory && snapshot.telemetry.dailyElecKwh === 0 && state.dailyHistory.length > 0) {
    // Fallback daily cost if MELCloud only provided daily granularity
    const latestDay = state.dailyHistory[state.dailyHistory.length - 1];
    if (latestDay && latestDay.costEur > 0) {
      state.telemetry.dailyCostEur = latestDay.costEur;
      state.telemetry.monthlyProjectedEur = Math.round(latestDay.costEur * 30 * 100) / 100;
    }
  }
  state.connection.lastSyncAt = now.toISOString();
}

function validateCurvePoints(points: unknown): CurvePoint[] | null {
  if (!Array.isArray(points) || points.length < 2 || points.length > 8) return null;
  const cleaned: CurvePoint[] = [];
  for (const pt of points) {
    if (typeof pt !== 'object' || pt === null) return null;
    const raw = pt as Record<string, unknown>;
    if (typeof raw.outdoorTemp !== 'number' || typeof raw.flowTemp !== 'number') return null;
    if (!Number.isFinite(raw.outdoorTemp) || !Number.isFinite(raw.flowTemp)) return null;
    cleaned.push({
      outdoorTemp: Math.max(-25, Math.min(25, Math.round(raw.outdoorTemp * 10) / 10)),
      flowTemp: Math.max(20, Math.min(60, Math.round(raw.flowTemp * 10) / 10)),
    });
  }
  return cleaned.sort((a, b) => a.outdoorTemp - b.outdoorTemp);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));

  // Baseline security headers for all responses
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, readOnlyMode: true, timestamp: new Date().toISOString() });
  });

  // Weather forecast proxy for La Biolle (73410, Savoie) via Open-Meteo (20 min cache)
  interface FutureWeatherDay {
    dateIso: string;
    tempMin: number | null;
    tempMax: number | null;
    tempMean: number | null;
    hourlyTemps: Array<number | null>;
  }
  interface N1WeatherDay {
    dateIso: string;
    hourlyTemps: Array<number | null>;
    tempMin: number | null;
    tempMax: number | null;
    tempMean: number | null;
  }
  interface WeatherCachePayload {
    city: string;
    source: string;
    dateIso: string;
    hourlyTemps: Array<number | null>;
    hourlyCodes: Array<number | null>;
    tempMin: number | null;
    tempMax: number | null;
    futureDays: FutureWeatherDay[];
    n1Day?: N1WeatherDay | null;
    fetchedAt: string;
    stale?: boolean;
  }
  let laBiolleWeatherCache: { data: WeatherCachePayload; expiresAt: number } | null = null;
  let laBiolleN1Cache: { dateIso: string; data: N1WeatherDay | null; expiresAt: number } | null = null;

  const getSameDayLastYearIso = (ymd: string): string => {
    const [yStr, mStr, dStr] = ymd.split('-');
    const y = Number.parseInt(yStr, 10) - 1;
    const m = Number.parseInt(mStr, 10);
    let d = Number.parseInt(dStr, 10);
    if (m === 2 && d === 29) {
      const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      if (!isLeap) d = 28;
    }
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  const fetchLaBiolleN1Day = async (todayParis: string): Promise<N1WeatherDay | null> => {
    const n1Iso = getSameDayLastYearIso(todayParis);
    const now = Date.now();
    if (laBiolleN1Cache && laBiolleN1Cache.dateIso === n1Iso && laBiolleN1Cache.expiresAt > now) {
      return laBiolleN1Cache.data;
    }
    try {
      const archiveUrl =
        'https://archive-api.open-meteo.com/v1/archive?latitude=45.7556&longitude=5.9286' +
        `&start_date=${n1Iso}&end_date=${n1Iso}&hourly=temperature_2m&timezone=Europe%2FParis`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const upstream = await fetch(archiveUrl, { signal: controller.signal });
      clearTimeout(timeout);
      if (!upstream.ok) {
        throw new Error(`Open-Meteo archive HTTP ${upstream.status}`);
      }
      const raw = (await upstream.json()) as {
        hourly?: { time?: string[]; temperature_2m?: Array<number | null> };
      };
      const times = raw.hourly?.time ?? [];
      const temps = raw.hourly?.temperature_2m ?? [];
      const hourlyTemps: Array<number | null> = new Array(24).fill(null);
      for (let i = 0; i < times.length; i++) {
        const tStr = String(times[i] ?? '');
        if (tStr.length < 13 || tStr.slice(0, 10) !== n1Iso) continue;
        const hh = Number.parseInt(tStr.slice(11, 13), 10);
        if (!Number.isFinite(hh) || hh < 0 || hh >= 24) continue;
        const tv = temps[i];
        hourlyTemps[hh] =
          typeof tv === 'number' && Number.isFinite(tv) ? Math.round(tv * 10) / 10 : null;
      }
      const valid = hourlyTemps.filter((x): x is number => x !== null);
      const n1Data: N1WeatherDay | null =
        valid.length > 0
          ? {
              dateIso: n1Iso,
              hourlyTemps,
              tempMin: Math.min(...valid),
              tempMax: Math.max(...valid),
              tempMean:
                Math.round((valid.reduce((s, v) => s + v, 0) / valid.length) * 10) / 10,
            }
          : null;
      laBiolleN1Cache = {
        dateIso: n1Iso,
        data: n1Data,
        expiresAt: now + (n1Data ? 24 * 60 * 60_000 : 15 * 60_000),
      };
      return n1Data;
    } catch {
      laBiolleN1Cache = { dateIso: n1Iso, data: null, expiresAt: now + 10 * 60_000 };
      return null;
    }
  };

  app.get('/api/weather/la-biolle', async (_req: Request, res: Response) => {
    const now = Date.now();
    const todayParis = getParisTodayYmd();
    if (
      laBiolleWeatherCache &&
      laBiolleWeatherCache.expiresAt > now &&
      laBiolleWeatherCache.data.dateIso === todayParis
    ) {
      res.json(laBiolleWeatherCache.data);
      return;
    }
    try {
      const url =
        'https://api.open-meteo.com/v1/forecast?latitude=45.7556&longitude=5.9286' +
        '&hourly=temperature_2m,weather_code&daily=temperature_2m_min,temperature_2m_max' +
        '&timezone=Europe%2FParis&forecast_days=7';
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const [upstream, n1Day] = await Promise.all([
        fetch(url, { signal: controller.signal }),
        fetchLaBiolleN1Day(todayParis),
      ]);
      clearTimeout(timeout);
      if (!upstream.ok) {
        throw new Error(`Open-Meteo HTTP ${upstream.status}`);
      }
      const raw = (await upstream.json()) as {
        hourly?: { time?: string[]; temperature_2m?: Array<number | null>; weather_code?: Array<number | null> };
        daily?: { time?: string[]; temperature_2m_min?: Array<number | null>; temperature_2m_max?: Array<number | null> };
      };
      const times = raw.hourly?.time ?? [];
      const temps = raw.hourly?.temperature_2m ?? [];
      const codes = raw.hourly?.weather_code ?? [];
      const dayHourlyMap = new Map<string, Array<number | null>>();
      const hourlyTemps: Array<number | null> = new Array(24).fill(null);
      const hourlyCodes: Array<number | null> = new Array(24).fill(null);
      for (let i = 0; i < times.length; i++) {
        const tStr = String(times[i] ?? '');
        if (tStr.length < 13) continue;
        const dayKey = tStr.slice(0, 10);
        const hh = Number.parseInt(tStr.slice(11, 13), 10);
        if (!Number.isFinite(hh) || hh < 0 || hh >= 24) continue;
        const tv = temps[i];
        const cleanT = typeof tv === 'number' && Number.isFinite(tv) ? Math.round(tv * 10) / 10 : null;
        let arr = dayHourlyMap.get(dayKey);
        if (!arr) {
          arr = new Array(24).fill(null);
          dayHourlyMap.set(dayKey, arr);
        }
        arr[hh] = cleanT;
        if (dayKey === todayParis) {
          const cv = codes[i];
          hourlyTemps[hh] = cleanT;
          hourlyCodes[hh] = typeof cv === 'number' && Number.isFinite(cv) ? cv : null;
        }
      }
      const dTimes = raw.daily?.time ?? [];
      const dIdx = dTimes.indexOf(todayParis);
      const tempMin =
        dIdx >= 0 && typeof raw.daily?.temperature_2m_min?.[dIdx] === 'number'
          ? Math.round(raw.daily.temperature_2m_min[dIdx]! * 10) / 10
          : null;
      const tempMax =
        dIdx >= 0 && typeof raw.daily?.temperature_2m_max?.[dIdx] === 'number'
          ? Math.round(raw.daily.temperature_2m_max[dIdx]! * 10) / 10
          : null;

      const futureDays: FutureWeatherDay[] = [];
      for (let i = 0; i < dTimes.length; i++) {
        const dKey = dTimes[i];
        if (!dKey || dKey <= todayParis) continue;
        const hArr = dayHourlyMap.get(dKey) ?? new Array<number | null>(24).fill(null);
        const validH = hArr.filter((x): x is number => x !== null);
        const fMin =
          typeof raw.daily?.temperature_2m_min?.[i] === 'number'
            ? Math.round(raw.daily.temperature_2m_min[i]! * 10) / 10
            : null;
        const fMax =
          typeof raw.daily?.temperature_2m_max?.[i] === 'number'
            ? Math.round(raw.daily.temperature_2m_max[i]! * 10) / 10
            : null;
        const fMean =
          validH.length > 0
            ? Math.round((validH.reduce((s, v) => s + v, 0) / validH.length) * 10) / 10
            : fMin !== null && fMax !== null
            ? Math.round(((fMin + fMax) / 2) * 10) / 10
            : null;
        futureDays.push({
          dateIso: dKey,
          tempMin: fMin,
          tempMax: fMax,
          tempMean: fMean,
          hourlyTemps: hArr,
        });
      }

      const payload: WeatherCachePayload = {
        city: 'La Biolle (73410)',
        source: 'Open-Meteo',
        dateIso: todayParis,
        hourlyTemps,
        hourlyCodes,
        tempMin,
        tempMax,
        futureDays,
        n1Day,
        fetchedAt: new Date().toISOString(),
      };
      laBiolleWeatherCache = { data: payload, expiresAt: now + 20 * 60_000 };
      res.json(payload);
    } catch (err) {
      if (laBiolleWeatherCache) {
        res.json({ ...laBiolleWeatherCache.data, stale: true });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Météo La Biolle indisponible',
      });
    }
  });

  // Fetch live Ecodan state (strictly read-only: advances simulator or polls MELCloud GET /context)
  app.get('/api/ecodan/state', async (req: Request, res: Response) => {
    const resolved = resolveReadSession(req);
    if ('errorStatus' in resolved) {
      res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
      return;
    }
    const { session, isShared } = resolved;
    if (session.melcloudAuth) {
      try {
        const { snapshot, unitMeta } = await refreshMelcloudState(
          session.melcloudAuth,
          session.state.tariff
        );
        mergeSnapshotIntoState(session.state, snapshot, unitMeta);
        session.state.connection.lastError = null;
      } catch (err) {
        session.state.connection.lastError =
          err instanceof Error ? err.message : 'Erreur de rafraîchissement MELCloud';
      }
    } else {
      stepSimulation(session.state);
      session.state.zoneStats = buildSimulationZoneStats(session.state, 'today');
      session.state.yesterdayZoneStats = buildSimulationZoneStats(session.state, 'yesterday');
    }
    res.json(isShared ? redactStateForShare(session.state) : session.state);
  });

  const getParisTodayYmd = (): string =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

  const shiftYmdStr = (ymd: string, deltaDays: number): string => {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  };

  const isValidCalendarYmd = (ymd: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    );
  };

  // Historical single calendar day (00h00 -> 00h00 Paris) hourly & zone breakdown
  app.get('/api/ecodan/day', async (req: Request, res: Response) => {
    const resolved = resolveReadSession(req);
    if ('errorStatus' in resolved) {
      res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
      return;
    }
    const { session } = resolved;
    const todayYmd = getParisTodayYmd();
    const yesterdayYmd = shiftYmdStr(todayYmd, -1);
    const minYmd = shiftYmdStr(todayYmd, -31);
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : todayYmd;

    if (!isValidCalendarYmd(rawDate)) {
      res.status(400).json({ error: 'Format de date invalide (attendu YYYY-MM-DD).' });
      return;
    }
    if (rawDate > todayYmd) {
      res.status(400).json({ error: 'Impossible de consulter une date future.' });
      return;
    }
    if (rawDate < minYmd) {
      res.status(400).json({ error: 'Historique limité aux 31 derniers jours.' });
      return;
    }

    if (!session.melcloudAuth || session.melcloudAuth.platform !== 'melcloud_home') {
      if (rawDate === todayYmd) {
        stepSimulation(session.state);
        session.state.zoneStats = buildSimulationZoneStats(session.state, 'today');
        const payload: DayZoneArchive = {
          dayYmd: todayYmd,
          label: 'Aujourd’hui',
          hourlyHistory: session.state.hourlyHistory,
          zoneStats: session.state.zoneStats,
        };
        res.json(payload);
        return;
      }
      if (rawDate === yesterdayYmd) {
        const yestStats =
          session.state.yesterdayZoneStats ?? buildSimulationZoneStats(session.state, 'yesterday');
        const payload: DayZoneArchive = {
          dayYmd: yesterdayYmd,
          label: 'Hier',
          hourlyHistory: session.state.yesterdayHourlyHistory ?? [],
          zoneStats: yestStats,
        };
        res.json(payload);
        return;
      }
      res.json(buildSimulationDayArchive(session.state, rawDate));
      return;
    }

    try {
      const archive = await fetchMelcloudDayArchive(session.melcloudAuth, rawDate, session.state);
      res.json(archive);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur lors de la récupération de la journée MELCloud.',
      });
    }
  });

  // Multi-day zone comparison (2 to 15 days, default 7 days)
  app.get('/api/ecodan/zone-stats/history', async (req: Request, res: Response) => {
    const resolved = resolveReadSession(req);
    if ('errorStatus' in resolved) {
      res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
      return;
    }
    const { session } = resolved;
    const rawDays = Number(req.query.days ?? 7);
    const days = Number.isFinite(rawDays) ? Math.max(2, Math.min(15, Math.round(rawDays))) : 7;

    if (!session.melcloudAuth || session.melcloudAuth.platform !== 'melcloud_home') {
      stepSimulation(session.state);
      session.state.zoneStats = buildSimulationZoneStats(session.state, 'today');
      session.state.yesterdayZoneStats = buildSimulationZoneStats(session.state, 'yesterday');

      const todayYmd = getParisTodayYmd();
      const yesterdayYmd = shiftYmdStr(todayYmd, -1);
      const list: DayZoneArchive[] = [];
      for (let i = days - 1; i >= 0; i--) {
        const ymd = shiftYmdStr(todayYmd, -i);
        if (ymd === todayYmd) {
          list.push({
            dayYmd: todayYmd,
            label: 'Aujourd’hui',
            hourlyHistory: session.state.hourlyHistory,
            zoneStats: session.state.zoneStats,
          });
        } else if (ymd === yesterdayYmd) {
          list.push({
            dayYmd: yesterdayYmd,
            label: 'Hier',
            hourlyHistory: session.state.yesterdayHourlyHistory ?? [],
            zoneStats: session.state.yesterdayZoneStats,
          });
        } else {
          list.push(buildSimulationDayArchive(session.state, ymd));
        }
      }
      res.json({ days: list });
      return;
    }

    try {
      const list = await fetchMelcloudMultiDayHistory(session.melcloudAuth, session.state, days);
      res.json({ days: list });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement de l’historique multi-jours.',
      });
    }
  });

  // Control commands are strictly blocked in Read-Only Analysis mode
  app.post('/api/ecodan/control', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    if (session.state.readOnlyMode) {
      res.status(403).json({
        error: 'Mode analyse lecture seule actif : aucune commande ne peut être envoyée à la pompe à chaleur.',
      });
      return;
    }
    res.status(403).json({ error: 'Pilotage verrouillé.' });
  });

  // Heating curve modification is blocked in Read-Only Analysis mode
  app.put('/api/ecodan/curve', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    if (session.state.readOnlyMode) {
      res.status(403).json({
        error: 'Mode analyse lecture seule actif : la modification de loi d’eau est verrouillée.',
      });
      return;
    }
    const body = req.body as { zoneId?: number; curve?: unknown };
    const validated = validateCurvePoints(body.curve);
    if (!validated) {
      res.status(400).json({ error: 'Points de loi d’eau invalides.' });
      return;
    }
    res.status(403).json({ error: 'Pilotage verrouillé.' });
  });

  // Local tariff calculation parameters (analysis only, never sent to PAC)
  app.put('/api/ecodan/tariff', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : modification tarifaire interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    const incoming = req.body as Partial<TariffConfig>;
    if (typeof incoming !== 'object' || incoming === null) {
      res.status(400).json({ error: 'Configuration tarifaire invalide.' });
      return;
    }

    const t = session.state.tariff;
    if (incoming.plan === 'base' || incoming.plan === 'hphc' || incoming.plan === 'tempo') {
      t.plan = incoming.plan;
    }
    if (incoming.tempoColorToday === 'bleu' || incoming.tempoColorToday === 'blanc' || incoming.tempoColorToday === 'rouge') {
      t.tempoColorToday = incoming.tempoColorToday;
    }
    if (typeof incoming.basePriceEur === 'number' && incoming.basePriceEur > 0 && incoming.basePriceEur < 3) {
      t.basePriceEur = Math.round(incoming.basePriceEur * 10000) / 10000;
    }
    if (typeof incoming.hpPriceEur === 'number' && incoming.hpPriceEur > 0 && incoming.hpPriceEur < 3) {
      t.hpPriceEur = Math.round(incoming.hpPriceEur * 10000) / 10000;
    }
    if (typeof incoming.hcPriceEur === 'number' && incoming.hcPriceEur > 0 && incoming.hcPriceEur < 3) {
      t.hcPriceEur = Math.round(incoming.hcPriceEur * 10000) / 10000;
    }
    if (typeof incoming.hcStartHour === 'number' && incoming.hcStartHour >= 0 && incoming.hcStartHour <= 23) {
      t.hcStartHour = Math.floor(incoming.hcStartHour);
    }
    if (typeof incoming.hcEndHour === 'number' && incoming.hcEndHour >= 0 && incoming.hcEndHour <= 23) {
      t.hcEndHour = Math.floor(incoming.hcEndHour);
    }

    recalculateHistoryCosts(session.state);
    if (session.melcloudAuth) {
      recomputeAuthZoneStats(session.melcloudAuth, session.state);
    } else {
      session.state.zoneStats = buildSimulationZoneStats(session.state, 'today');
      session.state.yesterdayZoneStats = buildSimulationZoneStats(session.state, 'yesterday');
    }
    res.json(session.state);
  });

  // Automation rule toggling is blocked in Read-Only Analysis mode
  app.put('/api/ecodan/rules/:id', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    if (session.state.readOnlyMode) {
      res.status(403).json({
        error: 'Mode analyse lecture seule actif : les règles de pilotage sont verrouillées.',
      });
      return;
    }
    res.status(403).json({ error: 'Pilotage verrouillé.' });
  });

  // Opt-in live read-only sharing endpoints (QR code for spouse / family)
  app.get('/api/share/status', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    res.json({
      enabled: Boolean(session.shareKey),
      shareKey: session.shareKey ?? null,
    });
  });

  app.post('/api/share/enable', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    if (!session.shareKey) {
      const key = crypto.randomBytes(16).toString('hex');
      session.shareKey = key;
      activeShares.set(key, session.id);
    }
    res.json({
      enabled: true,
      shareKey: session.shareKey,
    });
  });

  app.post('/api/share/revoke', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const session = getOrCreateSession(req);
    if (session.shareKey) {
      activeShares.delete(session.shareKey);
      session.shareKey = undefined;
    }
    res.json({
      enabled: false,
      shareKey: null,
    });
  });

  // Connect real MELCloud Home or Classic account in Read-Only Analysis mode
  app.post('/api/melcloud/connect', async (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    if (!checkConnectRateLimit(req)) {
      res.status(429).json({
        error: 'Trop de tentatives de connexion. Patientez quelques minutes avant de réessayer.',
      });
      return;
    }

    const body = req.body as {
      platform?: string;
      username?: string;
      password?: string;
      homeSessionToken?: string;
    };

    if (body.platform !== 'melcloud_home' && body.platform !== 'melcloud_classic') {
      res.status(400).json({ error: 'Plateforme MELCloud non prise en charge.' });
      return;
    }

    try {
      const baseState = createInitialEcodanState();
      const { auth, snapshot, unitMeta } = await connectMelcloudAccount(
        {
          platform: body.platform,
          username: body.username,
          password: body.password,
          homeSessionToken: body.homeSessionToken,
        },
        baseState.tariff
      );

      // Generate isolated 256-bit session token held only in browser RAM & server RAM
      const sessionToken = crypto.randomBytes(32).toString('hex');
      baseState.readOnlyMode = true;
      baseState.connection = {
        source: auth.platform,
        connected: true,
        accountLabel: auth.accountLabel,
        deviceId: auth.deviceId,
        unitModel: unitMeta?.unitModel ?? 'Mitsubishi Ecodan Zubadan 14 kW (MELCloud)',
        wifiAdapter:
          unitMeta?.wifiAdapter ??
          (auth.platform === 'melcloud_home'
            ? 'MAC-597IF-E · MELCloud Home'
            : 'MAC-567/577 · MELCloud Classic'),
        controllerVersion: unitMeta?.controllerVersion ?? 'FTC5 / FTC6',
        lastSyncAt: new Date().toISOString(),
        pollingIntervalSec: 30,
        lastError: null,
        flowTempEstimated: unitMeta?.flowTempEstimated ?? false,
        powerEstimatedFromEnergy: unitMeta?.powerEstimatedFromEnergy ?? false,
        internalTempSource: unitMeta?.internalTempSource ?? 'estimated',
        roomTempResolution: unitMeta?.roomTempResolution ?? 0.5,
      };
      mergeSnapshotIntoState(baseState, snapshot);

      sessions.set(sessionToken, {
        id: sessionToken,
        state: baseState,
        melcloudAuth: auth,
        lastAccessMs: Date.now(),
      });

      res.json({ sessionToken, state: baseState });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Échec d’authentification MELCloud.',
      });
    }
  });

  // Disconnect MELCloud session and purge session token from server RAM
  app.post('/api/melcloud/disconnect', (req: Request, res: Response) => {
    if (extractShareKey(req) !== null) {
      res.status(403).json({ error: 'Accès partagé en lecture seule : action interdite.' });
      return;
    }
    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    if (SESSION_TOKEN_REGEX.test(bearerToken)) {
      const existing = sessions.get(bearerToken);
      if (existing?.shareKey) {
        activeShares.delete(existing.shareKey);
      }
      sessions.delete(bearerToken);
    }
    res.json(createInitialEcodanState());
  });

  // Enedis Linky Gateway daily kWh proxy (Conso API / MyElectricalData)
  app.post('/api/enedis/daily', async (req: Request, res: Response) => {
    if (!checkEnedisRateLimit(req)) {
      res.status(429).json({
        error: 'Trop de tentatives Enedis. Patientez quelques minutes avant de réessayer.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      provider?: unknown;
      prm?: unknown;
      token?: unknown;
      startDate?: unknown;
      endDate?: unknown;
    };

    const provider: EnedisGatewayProvider =
      body.provider === 'myelectricaldata' ? 'myelectricaldata' : 'conso_api';
    const prm = typeof body.prm === 'string' ? body.prm.replace(/\s+/g, '') : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const startDate = typeof body.startDate === 'string' ? body.startDate.trim() : '';
    const endDate = typeof body.endDate === 'string' ? body.endDate.trim() : '';

    try {
      const result = await fetchEnedisDailyConsumption({
        provider,
        prm,
        token,
        startDate,
        endDate,
      });
      res.json(result);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Impossible de contacter la passerelle Enedis.';
      const status = msg.includes('PRM') || msg.includes('requis') || msg.includes('Dates') ? 400 : 502;
      res.status(status).json({ error: msg });
    }
  });

  // System version & GitHub/git update checks (V1.1)
  app.get('/api/system/version', async (_req: Request, res: Response) => {
    const version = readAppPackageVersion();
    const gitInfo = await detectLocalGitInfo();
    const envRepo =
      process.env.GITHUB_REPO && REPO_SLUG_REGEX.test(process.env.GITHUB_REPO.trim())
        ? process.env.GITHUB_REPO.trim()
        : null;
    const payload: SystemVersionInfo = {
      version,
      displayVersion: formatDisplayVersion(version),
      lastModifiedDate: readLastModifiedDateLabel(),
      gitAvailable: gitInfo.gitAvailable,
      hasGitRemote: gitInfo.hasGitRemote,
      repoSlug: gitInfo.repoSlug ?? envRepo,
    };
    res.json(payload);
  });

  app.post('/api/system/check-update', async (req: Request, res: Response) => {
    const version = readAppPackageVersion();
    const displayVersion = formatDisplayVersion(version);
    const gitInfo = await detectLocalGitInfo();
    const body = (req.body ?? {}) as { repoSlug?: string };
    const requestedSlug = typeof body.repoSlug === 'string' ? body.repoSlug.trim() : '';
    const envRepo =
      process.env.GITHUB_REPO && REPO_SLUG_REGEX.test(process.env.GITHUB_REPO.trim())
        ? process.env.GITHUB_REPO.trim()
        : '';

    const candidateSlug = requestedSlug || gitInfo.repoSlug || envRepo;
    const validSlug = candidateSlug && REPO_SLUG_REGEX.test(candidateSlug) ? candidateSlug : null;

    if (requestedSlug && !validSlug) {
      const invalidRes: UpdateCheckResult = {
        currentVersion: displayVersion,
        latestVersion: null,
        updateAvailable: false,
        canApplyGitPull: gitInfo.hasGitRemote,
        status: 'error',
        message: 'Format de dépôt GitHub invalide. Utilisez utilisateur/nom-du-depot.',
        checkedAt: new Date().toISOString(),
      };
      res.status(400).json(invalidRes);
      return;
    }

    // 1. Check local git remote if running from a cloned repository
    if (gitInfo.hasGitRemote) {
      try {
        await execFileAsync('git', ['fetch', '--quiet', 'origin'], {
          cwd: process.cwd(),
          timeout: 8_000,
        });
        const { stdout: countOut } = await execFileAsync(
          'git',
          ['rev-list', '--count', 'HEAD..@{u}'],
          { cwd: process.cwd(), timeout: 3_000 }
        );
        const behindCount = Number.parseInt(countOut.trim(), 10) || 0;
        const payload: UpdateCheckResult = {
          currentVersion: displayVersion,
          latestVersion: behindCount > 0 ? 'Nouveau commit GitHub' : displayVersion,
          updateAvailable: behindCount > 0,
          canApplyGitPull: true,
          status: behindCount > 0 ? 'update_available' : 'up_to_date',
          message:
            behindCount > 0
              ? `${behindCount} mise(s) à jour disponible(s) sur votre dépôt Git.`
              : `Votre application (${displayVersion}) est à jour avec le dépôt Git.`,
          releaseUrl: validSlug ? `https://github.com/${validSlug}` : undefined,
          repoSlug: validSlug,
          checkedAt: new Date().toISOString(),
        };
        res.json(payload);
        return;
      } catch {
        // Fallback to GitHub REST check if upstream tracking branch is not set
      }
    }

    if (!validSlug) {
      const noRepoRes: UpdateCheckResult = {
        currentVersion: displayVersion,
        latestVersion: displayVersion,
        updateAvailable: false,
        canApplyGitPull: false,
        status: 'no_repo_configured',
        message: `Version actuelle ${displayVersion}. Indiquez votre dépôt GitHub (utilisateur/depot) pour vérifier les mises à jour en ligne.`,
        checkedAt: new Date().toISOString(),
      };
      res.json(noRepoRes);
      return;
    }

    // 2. Query GitHub public release / package.json on main branch
    try {
      const ghHeaders = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ecodan-cockpit-updater',
      };
      let remoteVer: string | null = null;
      let releaseUrl = `https://github.com/${validSlug}`;

      const relRes = await fetch(
        `https://api.github.com/repos/${validSlug}/releases/latest`,
        { headers: ghHeaders, signal: AbortSignal.timeout(6_000) }
      );
      if (relRes.ok) {
        const relJson = (await relRes.json()) as { tag_name?: string; html_url?: string };
        if (relJson.tag_name) remoteVer = relJson.tag_name;
        if (relJson.html_url) releaseUrl = relJson.html_url;
      }

      if (!remoteVer) {
        const pkgRes = await fetch(
          `https://raw.githubusercontent.com/${validSlug}/main/package.json`,
          { headers: { 'User-Agent': 'ecodan-cockpit-updater' }, signal: AbortSignal.timeout(6_000) }
        );
        if (pkgRes.ok) {
          const pkgJson = (await pkgRes.json()) as { version?: string };
          if (pkgJson.version) remoteVer = pkgJson.version;
        }
      }

      if (!remoteVer) {
        const notFoundRes: UpdateCheckResult = {
          currentVersion: displayVersion,
          latestVersion: null,
          updateAvailable: false,
          canApplyGitPull: gitInfo.hasGitRemote,
          status: 'error',
          message: `Impossible de lire la version sur github.com/${validSlug} (dépôt introuvable ou privé).`,
          releaseUrl,
          repoSlug: validSlug,
          checkedAt: new Date().toISOString(),
        };
        res.json(notFoundRes);
        return;
      }

      const remoteDisplay = formatDisplayVersion(remoteVer);
      const isNewer = compareSemver(remoteVer, version) > 0;
      const checkRes: UpdateCheckResult = {
        currentVersion: displayVersion,
        latestVersion: remoteDisplay,
        updateAvailable: isNewer,
        canApplyGitPull: gitInfo.hasGitRemote,
        status: isNewer ? 'update_available' : 'up_to_date',
        message: isNewer
          ? `Nouvelle version ${remoteDisplay} disponible sur GitHub (installée : ${displayVersion}).`
          : `PAC Cockpit ${displayVersion} est déjà à jour sur github.com/${validSlug}.`,
        releaseUrl,
        repoSlug: validSlug,
        checkedAt: new Date().toISOString(),
      };
      res.json(checkRes);
    } catch {
      const errRes: UpdateCheckResult = {
        currentVersion: displayVersion,
        latestVersion: null,
        updateAvailable: false,
        canApplyGitPull: gitInfo.hasGitRemote,
        status: 'error',
        message: 'Erreur réseau lors de la vérification GitHub.',
        repoSlug: validSlug,
        checkedAt: new Date().toISOString(),
      };
      res.json(errRes);
    }
  });

  app.post('/api/system/apply-update', async (_req: Request, res: Response) => {
    const gitInfo = await detectLocalGitInfo();
    if (!gitInfo.hasGitRemote) {
      res.status(400).json({
        ok: false,
        message:
          'Mise à jour automatique git disponible uniquement depuis une installation clonée avec git.',
      });
      return;
    }
    try {
      const { stdout } = await execFileAsync('git', ['pull', '--ff-only'], {
        cwd: process.cwd(),
        timeout: 15_000,
      });
      res.json({
        ok: true,
        message:
          stdout.trim() ||
          'Mise à jour téléchargée. Redémarrez le serveur pour appliquer les changements.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message:
          err instanceof Error
            ? `Échec du git pull : ${err.message}`
            : 'Échec du git pull.',
      });
    }
  });

  // Vite middleware (development) or static assets (production)
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build missing');
      }
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Ecodan Cockpit server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Ecodan Cockpit server:', err);
  process.exit(1);
});
