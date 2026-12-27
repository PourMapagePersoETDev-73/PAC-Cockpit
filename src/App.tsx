import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowDownCircle,
  BarChart3,
  CalendarPlus,
  CheckCircle2,
  Compass,
  Eye,
  Home,
  LayoutGrid,
  LineChart,
  Link2,
  Loader2,
  Lock,
  Menu,
  Minus,
  Palette,
  PieChart,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Table2,
  Thermometer,
  TrendingUp,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type {
  ControlCommandPayload,
  CurvePoint,
  DayZoneArchive,
  EcodanState,
  SystemVersionInfo,
  TariffConfig,
  ThemeId,
} from './shared/types.ts';
import type {
  ConsumptionGoals,
  DayEntry,
  EntriesMap,
  Params,
  ReferenceData,
  YearN1,
} from './types/pac.ts';
import {
  DEFAULT_CONSUMPTION_GOALS,
  EMPTY_REFERENCE,
  INITIAL_ENTRIES,
} from './data/initialData.ts';
import {
  addDaysIso,
  buildModel,
  deriveRealTtcTariff,
  diffDaysIso,
  fmtDateFr,
  getLatestEnteredDate,
  hasN1References,
  mergeEntries,
  todayIso,
  yesterdayIso,
} from './lib/pacEngine.ts';
import { downloadBlob, exportExcelWorkbook } from './lib/excelSync.ts';
import {
  getSavedExcelHandle,
  patchAndDownloadExcelFile,
  writeEntriesToLinkedExcel,
} from './lib/excelInPlaceWriter.ts';
import { generateMobileHtml } from './lib/mobilePublisher.ts';
import {
  computeEdfTtcFromKwh,
  fetchEnedisDaily,
  isEnedisConfigured,
  loadEnedisConfig,
  saveEnedisConfig,
  type EnedisDailyPoint,
  type EnedisGatewayConfig,
} from './lib/enedisSync.ts';
import { auth, db, formatFirebaseAuthError, googleProvider } from './lib/firebase.ts';
import {
  batchUpsertEntriesToCloud,
  bootstrapCloudWorkspaceIfEmpty,
  deleteDayEntryFromCloud,
  deleteEnedisSecretFromCloud,
  ensureUserWorkspace,
  loadEnedisSecretFromCloud,
  replaceEntriesInCloud,
  saveDayEntryToCloud,
  saveEnedisSecretToCloud,
  saveGoalsToCloud,
  saveReferenceToCloud,
  subscribeEntries,
  subscribeGoals,
  subscribeReference,
} from './lib/pacCloudSync.ts';
import { RealtimePowerChart } from './components/RealtimePowerChart.tsx';
import { ThermodynamicFlowCard } from './components/ThermodynamicFlowCard.tsx';
import { HeatingCurveEditor } from './components/HeatingCurveEditor.tsx';
import { EnergyHistoryView } from './components/EnergyHistoryView.tsx';
import { AutomationTariffView } from './components/AutomationTariffView.tsx';
import { MelcloudConnectView } from './components/MelcloudConnectView.tsx';
import {
  clearQuickMelcloudVault,
  hasQuickMelcloudVault,
  loadQuickMelcloudVault,
  saveQuickMelcloudVault,
} from './lib/melcloudQuickVault.ts';
import {
  MelcloudMirrorView,
  type MirrorSectionTab,
} from './components/MelcloudMirrorView.tsx';
import {
  createInitialEcodanState,
  recalculateHistoryCosts,
  stepSimulation,
} from '../server/ecodanEngine.ts';
import {
  buildSimulationDayArchive,
  buildSimulationZoneStats,
} from '../server/zoneStatsEngine.ts';
import { ThemeSelectorView } from './components/ThemeSelectorView.tsx';
import { UpdateModal } from './components/UpdateModal.tsx';
import { ZoneStatsView } from './components/ZoneStatsView.tsx';
import { SetpointSimulatorView } from './components/SetpointSimulatorView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { SuiviEntryView } from './components/SuiviEntryView.tsx';
import { SuiviDashboardView } from './components/SuiviDashboardView.tsx';
import { SuiviJournalView } from './components/SuiviJournalView.tsx';
import { SuiviSettingsView } from './components/SuiviSettingsView.tsx';
import { LightDashboardView } from './components/LightDashboardView.tsx';
import { ShareView } from './components/ShareView.tsx';

type NavTab =
  | 'dashboard'
  | 'realtime'
  | 'zone_stats'
  | 'optimizer'
  | 'curve'
  | 'history'
  | 'automation'
  | 'connection'
  | 'suivi_entry'
  | 'suivi_dashboard'
  | 'suivi_journal'
  | 'suivi_settings'
  | MirrorSectionTab
  | 'share'
  | 'theme';

type NavGroupKey = 'cockpit' | 'suivi' | 'mirror' | 'meta';

interface NavGroup {
  key: NavGroupKey;
  heading: string;
  items: Array<{ id: NavTab; label: string; icon: typeof Activity }>;
}

const DASHBOARD_ITEM: { id: NavTab; label: string; subtitle: string; icon: typeof Activity } = {
  id: 'dashboard',
  label: 'Tableau de bord',
  subtitle: 'Synthèse des 3 modules',
  icon: Home,
};

const NAV_GROUPS: NavGroup[] = [
  {
    key: 'cockpit',
    heading: 'Cockpit Ecodan',
    items: [
      { id: 'realtime', label: 'Temps réel', icon: Activity },
      { id: 'zone_stats', label: 'Stats par zone', icon: PieChart },
      { id: 'optimizer', label: 'Scénarios & Réglages', icon: Compass },
      { id: 'curve', label: 'Loi d’eau', icon: TrendingUp },
      { id: 'history', label: 'Consommation', icon: BarChart3 },
      { id: 'automation', label: 'Tarifs & Règles', icon: SlidersHorizontal },
      { id: 'connection', label: 'Connexion MELCloud', icon: Link2 },
    ],
  },
  {
    key: 'suivi',
    heading: 'Suivi PAC & Économies N-1',
    items: [
      { id: 'suivi_entry', label: 'Saisie & J-1', icon: CalendarPlus },
      { id: 'suivi_dashboard', label: 'Suivi N-1 & Budgets', icon: BarChart3 },
      { id: 'suivi_journal', label: 'Journal complet', icon: Table2 },
      { id: 'suivi_settings', label: 'Excel & Réglages', icon: SlidersHorizontal },
    ],
  },
  {
    key: 'mirror',
    heading: 'Miroir MELCloud Home',
    items: [
      { id: 'mirror_overview', label: 'Vue générale', icon: LayoutGrid },
      { id: 'mirror_comfort', label: 'Graphique de confort', icon: LineChart },
      { id: 'mirror_internal', label: 'Températures internes', icon: Thermometer },
      { id: 'mirror_energy', label: 'Énergie & COP', icon: BarChart3 },
      { id: 'mirror_wifi', label: 'Signal Wi-Fi', icon: Wifi },
      { id: 'mirror_errors', label: 'Journal d’erreurs', icon: AlertTriangle },
    ],
  },
  {
    key: 'meta',
    heading: 'Partage & Apparence',
    items: [
      { id: 'share', label: 'Partage & QR Code', icon: QrCode },
      { id: 'theme', label: 'Thème', icon: Palette },
    ],
  },
];

const ALL_NAV_ITEMS = [
  { id: DASHBOARD_ITEM.id, label: DASHBOARD_ITEM.label, icon: DASHBOARD_ITEM.icon },
  ...NAV_GROUPS.flatMap((g) => g.items),
];

const SESSION_STORAGE_KEY = 'ecodan_session_token';
const THEME_STORAGE_KEY = 'ecodan_theme';
const STORAGE_ENTRIES = 'suivi_pac_entries_v1';
const STORAGE_REF = 'suivi_pac_reference_v1';
const STORAGE_GOALS = 'suivi_pac_goals_v1';
const STORAGE_AUTO_EXCEL = 'suivi_pac_auto_excel_v1';

const VALID_THEMES: ThemeId[] = ['clair', 'sombre', 'bleu', 'vert'];
const SHARE_KEY_RE = /^[a-f0-9]{32}$/;
const VERSION_DATE = '27 déc. 2026';

function isMirrorTab(tab: NavTab): tab is MirrorSectionTab {
  return tab.startsWith('mirror_');
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadAutoExcelStorage(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_AUTO_EXCEL) === '1';
  } catch {
    return false;
  }
}

function readInitialUrlShare(): { mode: 'light' | 'full' | null; viewKey: string | null } {
  try {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('share');
    const mode = s === 'light' || s === 'full' ? s : null;
    const rawView = params.get('view');
    const viewKey = rawView && SHARE_KEY_RE.test(rawView) ? rawView : null;
    return { mode, viewKey };
  } catch {
    return { mode: null, viewKey: null };
  }
}

interface MelcloudDayMetrics {
  temp: number | null;
  pac_conso: number | null;
  pac_prod: number | null;
  cop_aff: number | null;
  remarque: string | null;
}

function extractPacMetricsFromArchive(
  ymd: string,
  archive: DayZoneArchive | null,
  fallbackState: EcodanState | null
): MelcloudDayMetrics {
  const isYest = ymd === yesterdayIso();
  const useYestFallback =
    isYest &&
    fallbackState &&
    (!archive ||
      (archive.hourlyHistory.length === 0 && (archive.zoneStats?.totalElecKwh ?? 0) <= 0));

  const zoneStats = useYestFallback
    ? fallbackState.yesterdayZoneStats
    : archive?.zoneStats;
  const hourly = useYestFallback
    ? fallbackState.yesterdayHourlyHistory ?? []
    : archive?.hourlyHistory ?? [];

  let temp: number | null = null;
  if (zoneStats && typeof zoneStats.outdoorAvg === 'number' && Number.isFinite(zoneStats.outdoorAvg)) {
    temp = Math.round(zoneStats.outdoorAvg * 10) / 10;
  } else if (hourly.length > 0) {
    const temps = hourly
      .map((h) => h.avgOutdoorTemp)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    if (temps.length > 0) {
      const avg = temps.reduce((s, v) => s + v, 0) / temps.length;
      temp = Math.round(avg * 10) / 10;
    }
  }

  let pacConso: number | null = null;
  if (hourly.length > 0) {
    const sumElec = hourly.reduce((s, h) => s + (h.elecPeakKwh || 0) + (h.elecOffPeakKwh || 0), 0);
    if (sumElec > 0.01) pacConso = Math.round(sumElec * 100) / 100;
  }
  if (pacConso === null && zoneStats && zoneStats.totalElecKwh > 0.01) {
    pacConso = Math.round(zoneStats.totalElecKwh * 100) / 100;
  }

  let pacProd: number | null = null;
  if (hourly.length > 0) {
    const sumThermal = hourly.reduce((s, h) => s + (h.thermalKwh || 0), 0);
    if (sumThermal > 0.01) pacProd = Math.round(sumThermal * 100) / 100;
  }
  if (pacProd === null && zoneStats && zoneStats.totalThermalKwh > 0.01) {
    pacProd = Math.round(zoneStats.totalThermalKwh * 100) / 100;
  }

  let copAff: number | null = null;
  if (pacConso !== null && pacConso > 0.05 && pacProd !== null && pacProd > 0) {
    copAff = Math.round((pacProd / pacConso) * 100) / 100;
  } else if (zoneStats && zoneStats.totalElecKwh > 0.05 && zoneStats.totalThermalKwh > 0) {
    copAff = Math.round((zoneStats.totalThermalKwh / zoneStats.totalElecKwh) * 100) / 100;
  }

  const dhwCycles = zoneStats?.regimes.find((r) => r.regime === 'dhw')?.cycles ?? 0;
  const remarque = dhwCycles > 0 ? `cycles ECS : ${dhwCycles}` : null;

  return {
    temp,
    pac_conso: pacConso,
    pac_prod: pacProd,
    cop_aff: copAff,
    remarque,
  };
}

function createEmptyDayEntry(): DayEntry {
  return {
    temp: null,
    pac_conso: null,
    pac_prod: null,
    cop_aff: null,
    edf_kwh: null,
    edf_eur: null,
    gaz_kwh: null,
    remarque: null,
  };
}

function BrandHeatLogo() {
  return (
    <svg
      viewBox="0 0 40 40"
      className="w-10 h-10 rounded-xl shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ecodanBrandGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0284C7" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id="pacWarmUnitGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F97316" />
          <stop offset="52%" stopColor="#DB2777" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="10" fill="url(#ecodanBrandGrad)" />
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="9"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.25"
      />
      <path
        d="M11 14V9.5h3v2.4L20 7.5l12 8.2h-2.5v15.8H10.5V15.7H8l3-1.7Z"
        fill="#BAE6FD"
        fillOpacity="0.22"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <rect
        x="12.5"
        y="18.2"
        width="15"
        height="10.2"
        rx="1.4"
        fill="url(#pacWarmUnitGrad)"
        stroke="#FDBA74"
        strokeWidth="1.4"
      />
      <line x1="15" y1="28.6" x2="15" y2="30.8" stroke="#FDBA74" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="25" y1="28.6" x2="25" y2="30.8" stroke="#FDBA74" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="17.3" cy="23.3" r="3.4" fill="#FB923C" fillOpacity="0.45" stroke="#FFF7ED" strokeWidth="1.25" />
      <path
        d="M17.3 23.3c0-1.4.9-2.1 1.4-1.6s-.3 1.4-1.4 1.6Zm0 0c1.4 0 2.1.9 1.6 1.4s-1.4-.3-1.6-1.4Zm0 0c0 1.4-.9 2.1-1.4 1.6s.3-1.4 1.4-1.6Zm0 0c-1.4 0-2.1-.9-1.6-1.4s1.4.3 1.6 1.4Z"
        fill="#FFFFFF"
      />
      <line x1="22.4" y1="20.7" x2="25.6" y2="20.7" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="22.4" y1="23.3" x2="25.6" y2="23.3" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="22.4" y1="25.9" x2="25.6" y2="25.9" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ConnectionChainBadge({
  connected,
  connecting = false,
}: {
  connected: boolean;
  connecting?: boolean;
}) {
  if (connecting) {
    return (
      <div
        title="Connexion à MELCloud en cours…"
        className="inline-flex flex-col items-center justify-center px-2 py-0.5 shrink-0"
      >
        <div className="relative flex items-center justify-center w-10 h-5">
          <span className="absolute inline-flex h-4 w-4 rounded-full bg-sky-400/40 animate-ping" />
          <Loader2 className="relative w-4 h-4 text-sky-500 animate-spin" strokeWidth={2.5} />
        </div>
        <span className="text-[9px] font-bold tracking-wider text-sky-600 leading-none mt-0.5 animate-pulse">
          CONNEXION…
        </span>
      </div>
    );
  }
  if (connected) {
    return (
      <div
        title="Connecté à MELCloud Home"
        className="inline-flex flex-col items-center justify-center px-2 py-0.5 shrink-0"
      >
        <svg viewBox="0 0 48 22" className="w-10 h-4" aria-hidden="true">
          <rect
            x="3"
            y="4"
            width="20"
            height="14"
            rx="7"
            fill="none"
            stroke="#16A34A"
            strokeWidth="3.2"
          />
          <rect
            x="25"
            y="4"
            width="20"
            height="14"
            rx="7"
            fill="none"
            stroke="#16A34A"
            strokeWidth="3.2"
          />
          <line
            x1="16"
            y1="11"
            x2="32"
            y2="11"
            stroke="#16A34A"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
        <span className="text-[9px] font-bold tracking-wider text-emerald-600 leading-none mt-0.5">
          CONNECTÉ
        </span>
      </div>
    );
  }
  return (
    <div
      title="MELCloud non connecté (mode simulation)"
      className="inline-flex flex-col items-center justify-center px-2 py-0.5 shrink-0"
    >
      <svg viewBox="0 0 48 28" className="w-10 h-5" aria-hidden="true">
        <path
          d="M17 9H11a5 5 0 0 0 0 10h6M31 9h6a5 5 0 0 1 0 10h-6"
          fill="none"
          stroke="#DC2626"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <line x1="24" y1="2" x2="24" y2="6" stroke="#DC2626" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="24" y1="22" x2="24" y2="26" stroke="#DC2626" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="18" y1="4" x2="20.5" y2="7" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" />
        <line x1="30" y1="4" x2="27.5" y2="7" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" />
        <line x1="18" y1="24" x2="20.5" y2="21" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" />
        <line x1="30" y1="24" x2="27.5" y2="21" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="text-[9px] font-bold tracking-wider text-red-600 leading-none">
        DÉCONNECTÉ
      </span>
    </div>
  );
}

export default function App() {
  const initialShare = useMemo(() => readInitialUrlShare(), []);
  const sharedViewKey = initialShare.viewKey;
  const [urlShareMode, setUrlShareMode] = useState<'light' | 'full' | null>(initialShare.mode);
  const [sharePreviewMode, setSharePreviewMode] = useState<'light' | 'full' | null>(null);

  const effectiveShareMode = sharePreviewMode ?? urlShareMode;
  const isReadOnlyViewer =
    Boolean(sharedViewKey) || effectiveShareMode === 'light' || effectiveShareMode === 'full';

  const isInsideMobilePreview = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get('mobilePreview') === '1';
    } catch {
      return false;
    }
  }, []);

  // Toujours démarrer sur Tableau de bord par défaut (sauf dans l'aperçu smartphone)
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('mobilePreview') === '1') {
        const reqTab = qs.get('tab') as NavTab | null;
        if (reqTab && ALL_NAV_ITEMS.some((it) => it.id === reqTab)) return reqTab;
      }
    } catch {
      // ignore
    }
    return 'dashboard';
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const [mobilePreviewWidth, setMobilePreviewWidth] = useState<360 | 390 | 430>(390);
  const [mobilePreviewKind, setMobilePreviewKind] = useState<'app' | 'light'>('app');
  const [mobilePreviewReloadKey, setMobilePreviewReloadKey] = useState(0);
  const mobilePreviewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  useEffect(() => {
    if (!mobilePreviewOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMobilePreviewOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobilePreviewOpen]);
  const [appVersion, setAppVersion] = useState('V1.1');
  const [versionDate, setVersionDate] = useState(VERSION_DATE);
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
      return saved && VALID_THEMES.includes(saved) ? saved : 'clair';
    } catch {
      return 'clair';
    }
  });
  const [sessionToken, setSessionToken] = useState<string | null>(() => {
    try {
      if (sharedViewKey) return null;
      return (
        window.localStorage.getItem(SESSION_STORAGE_KEY) ??
        window.sessionStorage.getItem(SESSION_STORAGE_KEY)
      );
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<EcodanState | null>(null);
  const [staticMode, setStaticMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [melcloudConnecting, setMelcloudConnecting] = useState(false);
  const [hasQuickMelcloud, setHasQuickMelcloud] = useState(false);
  const [quickConnecting, setQuickConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [shareRevokedError, setShareRevokedError] = useState<string | null>(null);

  // Live share key côté propriétaire (pour les QR codes)
  const [ownerShareKey, setOwnerShareKey] = useState<string | null>(null);
  const [enedisConfig, setEnedisConfig] = useState<EnedisGatewayConfig>(() => loadEnedisConfig());
  const enedisConfigRef = useRef(enedisConfig);
  enedisConfigRef.current = enedisConfig;
  const [cloudEnedisBackedUp, setCloudEnedisBackedUp] = useState(false);

  // Suivi PAC V1.5 — état local-first + synchronisation Cloud optionnelle
  const [entries, setEntries] = useState<EntriesMap>(() =>
    loadJsonStorage<EntriesMap>(STORAGE_ENTRIES, INITIAL_ENTRIES)
  );
  const [reference, setReference] = useState<ReferenceData>(() =>
    loadJsonStorage<ReferenceData>(STORAGE_REF, EMPTY_REFERENCE)
  );
  const [consumptionGoals, setConsumptionGoals] = useState<ConsumptionGoals>(() =>
    loadJsonStorage<ConsumptionGoals>(STORAGE_GOALS, DEFAULT_CONSUMPTION_GOALS)
  );

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const referenceRef = useRef(reference);
  referenceRef.current = reference;
  const goalsRef = useRef(consumptionGoals);
  goalsRef.current = consumptionGoals;

  const [suiviSelectedDate, setSuiviSelectedDate] = useState<string>(() => yesterdayIso());
  const userPickedSuiviDateRef = useRef(false);
  const handleSelectSuiviDate = useCallback((iso: string) => {
    userPickedSuiviDateRef.current = true;
    setSuiviSelectedDate(iso);
  }, []);
  const [linkedExcelName, setLinkedExcelName] = useState<string | null>(null);
  const [autoWriteExcel, setAutoWriteExcel] = useState<boolean>(loadAutoExcelStorage);
  const [writingExcel, setWritingExcel] = useState(false);
  const [suiviToast, setSuiviToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [autoPrefillNotice, setAutoPrefillNotice] = useState<string | null>(null);

  // Firebase optionnel (aucun blocage au démarrage)
  const cloudConfigured = Boolean(auth && db);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const showSuiviToast = useCallback((type: 'ok' | 'err', text: string) => {
    setSuiviToast({ type, text });
    window.setTimeout(() => setSuiviToast(null), 4500);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (sharedViewKey) {
      h['X-Share-Key'] = sharedViewKey;
    } else if (sessionToken) {
      h.Authorization = `Bearer ${sessionToken}`;
    }
    return h;
  }, [sessionToken, sharedViewKey]);

  const enterStaticMode = useCallback(() => {
    setStaticMode(true);
    setState((prev) => {
      if (prev) {
        const cloned: EcodanState = {
          ...prev,
          telemetry: { ...prev.telemetry },
          zone1: { ...prev.zone1 },
          zone2: { ...prev.zone2 },
          dhw: { ...prev.dhw },
          tariff: { ...prev.tariff },
          connection: { ...prev.connection },
        };
        const stepped = stepSimulation(cloned);
        stepped.zoneStats = buildSimulationZoneStats(stepped, 'today');
        stepped.yesterdayZoneStats = buildSimulationZoneStats(stepped, 'yesterday');
        return stepped;
      }
      const initial = createInitialEcodanState();
      initial.connection.accountLabel = 'Aperçu statique (Simulation locale)';
      initial.zoneStats = buildSimulationZoneStats(initial, 'today');
      initial.yesterdayZoneStats = buildSimulationZoneStats(initial, 'yesterday');
      return initial;
    });
    setErrorMsg(null);
  }, []);

  const fetchState = useCallback(
    async (manual = false) => {
      const isGithubStatic = window.location.hostname.endsWith('.github.io');
      if (isGithubStatic) {
        if (manual) setSyncing(true);
        enterStaticMode();
        setLoading(false);
        setSyncing(false);
        return;
      }
      if (manual) setSyncing(true);
      try {
        const res = await fetch('/api/ecodan/state', { headers: authHeaders() });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (res.status === 404 || !ct.includes('json')) {
          enterStaticMode();
          return;
        }
        if (res.status === 403 && sharedViewKey) {
          const errBody = (await res.json()) as { error?: string };
          setShareRevokedError(
            errBody.error ?? 'Ce lien de partage a expiré ou a été révoqué par le propriétaire.'
          );
          return;
        }
        if (!res.ok) throw new Error(`Erreur serveur (${res.status})`);
        const data = (await res.json()) as EcodanState;
        if (!sharedViewKey && sessionToken && data.connection.source === 'simulation') {
          try {
            window.localStorage.removeItem(SESSION_STORAGE_KEY);
            window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
          } catch {
            // ignore
          }
          setSessionToken(null);
        }
        setStaticMode(false);
        setState(data);
        setErrorMsg(null);
        setShareRevokedError(null);
      } catch (err) {
        if (window.location.hostname.endsWith('.github.io')) {
          enterStaticMode();
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Impossible de joindre le serveur.');
        }
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [authHeaders, enterStaticMode, sessionToken, sharedViewKey]
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Persistance locale Suivi PAC (sauf en accès partagé invité ou aperçu smartphone)
  useEffect(() => {
    if (sharedViewKey || isInsideMobilePreview) return;
    try {
      window.localStorage.setItem(STORAGE_ENTRIES, JSON.stringify(entries));
    } catch {
      // ignore quota
    }
  }, [entries, sharedViewKey, isInsideMobilePreview]);

  useEffect(() => {
    if (sharedViewKey || isInsideMobilePreview) return;
    try {
      window.localStorage.setItem(STORAGE_REF, JSON.stringify(reference));
    } catch {
      // ignore quota
    }
  }, [reference, sharedViewKey, isInsideMobilePreview]);

  useEffect(() => {
    if (sharedViewKey || isInsideMobilePreview) return;
    try {
      window.localStorage.setItem(STORAGE_GOALS, JSON.stringify(consumptionGoals));
    } catch {
      // ignore quota
    }
  }, [consumptionGoals, sharedViewKey, isInsideMobilePreview]);

  useEffect(() => {
    void getSavedExcelHandle().then((h) => {
      if (h?.name) setLinkedExcelName(h.name);
    });
  }, []);

  // État optionnel Firebase Auth & Firestore
  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setCloudUser(nextUser);
      if (nextUser && !nextUser.emailVerified) {
        setCloudError('Votre adresse e-mail Google doit être vérifiée pour synchroniser Firestore.');
        setCloudSyncing(false);
        setCloudEnedisBackedUp(false);
      } else if (!nextUser) {
        setCloudSyncing(false);
        setCloudEnedisBackedUp(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!cloudUser || !cloudUser.emailVerified || !db) return;

    let cancelled = false;
    let unsubEntries: (() => void) | null = null;
    let unsubRef: (() => void) | null = null;
    let unsubGoals: (() => void) | null = null;
    let announcedInitialSync = false;

    const handleSyncError = (err: Error) => {
      if (cancelled) return;
      setCloudError(err.message);
      setCloudSyncing(false);
    };

    const startSync = async () => {
      setCloudSyncing(true);
      try {
        await ensureUserWorkspace(cloudUser);
        if (cancelled) return;
        await bootstrapCloudWorkspaceIfEmpty(
          cloudUser.uid,
          entriesRef.current,
          referenceRef.current,
          goalsRef.current
        );
        if (cancelled) return;

        // Coffre-fort Enedis chiffré (AES-256-GCM) : restaure après vidage de cache ou sauvegarde la config locale
        try {
          const cloudEnedis = await loadEnedisSecretFromCloud(cloudUser.uid);
          if (!cancelled) {
            if (cloudEnedis) {
              setCloudEnedisBackedUp(true);
              if (!isEnedisConfigured(enedisConfigRef.current)) {
                enedisConfigRef.current = cloudEnedis;
                setEnedisConfig(cloudEnedis);
                saveEnedisConfig(cloudEnedis);
                showSuiviToast(
                  'ok',
                  'Jeton Enedis Linky restauré automatiquement depuis votre sauvegarde Cloud chiffrée.'
                );
              }
            } else if (isEnedisConfigured(enedisConfigRef.current)) {
              await saveEnedisSecretToCloud(cloudUser.uid, enedisConfigRef.current);
              if (!cancelled) setCloudEnedisBackedUp(true);
            } else {
              setCloudEnedisBackedUp(false);
            }
          }
        } catch {
          // non-blocking si le secret n'est pas encore présent
        }
        if (cancelled) return;

        unsubEntries = subscribeEntries(
          cloudUser.uid,
          (cloudEntries) => {
            if (cancelled) return;
            const count = Object.keys(cloudEntries).length;
            if (count > 0) {
              entriesRef.current = cloudEntries;
              setEntries(cloudEntries);
              const latest = getLatestEnteredDate(cloudEntries);
              if (!userPickedSuiviDateRef.current && latest) {
                setSuiviSelectedDate(latest);
              }
              if (!announcedInitialSync) {
                announcedInitialSync = true;
                showSuiviToast(
                  'ok',
                  `Synchronisation Google Firebase active : ${count} journée(s) récupérée(s)${
                    latest ? ` (jusqu’au ${fmtDateFr(latest)})` : ''
                  }.`
                );
              }
            }
            setCloudError(null);
            setCloudSyncing(false);
          },
          handleSyncError
        );

        unsubRef = subscribeReference(
          cloudUser.uid,
          (cloudRef) => {
            if (cancelled) return;
            referenceRef.current = cloudRef;
            setReference(cloudRef);
          },
          handleSyncError
        );

        unsubGoals = subscribeGoals(
          cloudUser.uid,
          (cloudGoals) => {
            if (cancelled) return;
            goalsRef.current = cloudGoals;
            setConsumptionGoals(cloudGoals);
          },
          handleSyncError
        );
      } catch (err) {
        if (!cancelled) {
          setCloudError(err instanceof Error ? err.message : 'Erreur de synchronisation Cloud.');
          setCloudSyncing(false);
        }
      }
    };

    void startSync();

    return () => {
      cancelled = true;
      unsubEntries?.();
      unsubRef?.();
      unsubGoals?.();
    };
  }, [cloudUser, showSuiviToast]);

  useEffect(() => {
    document.title = 'PAC Cockpit';
    if (!isInsideMobilePreview) {
      void fetchState(false);
    }
    void hasQuickMelcloudVault()
      .then(setHasQuickMelcloud)
      .catch(() => {});
    if (!window.location.hostname.endsWith('.github.io')) {
      fetch('/api/system/version')
        .then((r) => {
          const ct = (r.headers.get('content-type') ?? '').toLowerCase();
          return r.ok && ct.includes('json') ? r.json() : null;
        })
        .then((info: SystemVersionInfo | null) => {
          if (info?.displayVersion) setAppVersion(info.displayVersion);
          if (info?.lastModifiedDate) setVersionDate(info.lastModifiedDate);
        })
        .catch(() => {
          // fallback V1.1
        });
    }
  }, [fetchState, isInsideMobilePreview]);

  // Bridge parent <-> smartphone preview iframe (instant hydration, zero duplicate MELCloud fetch)
  const sendMobilePreviewSnapshot = useCallback(() => {
    const win = mobilePreviewIframeRef.current?.contentWindow;
    if (!win || !state) return;
    try {
      win.postMessage(
        {
          type: 'ECODAN_PREVIEW_INIT',
          payload: {
            state,
            theme,
            activeTab,
            entries,
            reference,
            consumptionGoals,
            appVersion,
            versionDate,
          },
        },
        window.location.origin
      );
    } catch {
      // ignore
    }
  }, [state, theme, activeTab, entries, reference, consumptionGoals, appVersion, versionDate]);

  // Parent side: respond to preview ready pings and push updates
  useEffect(() => {
    if (isInsideMobilePreview || !mobilePreviewOpen) return;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data && ev.data.type === 'ECODAN_PREVIEW_READY') {
        sendMobilePreviewSnapshot();
      }
    };
    window.addEventListener('message', onMsg);
    sendMobilePreviewSnapshot();
    return () => window.removeEventListener('message', onMsg);
  }, [isInsideMobilePreview, mobilePreviewOpen, sendMobilePreviewSnapshot]);

  // Iframe side: request live snapshot from parent immediately (with fallback to API fetch)
  useEffect(() => {
    if (!isInsideMobilePreview) return;
    let hydrated = false;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (!ev.data || ev.data.type !== 'ECODAN_PREVIEW_INIT' || !ev.data.payload) return;
      const p = ev.data.payload as {
        state?: EcodanState;
        theme?: ThemeId;
        entries?: EntriesMap;
        reference?: ReferenceData;
        consumptionGoals?: ConsumptionGoals;
        appVersion?: string;
        versionDate?: string;
      };
      hydrated = true;
      if (p.state) {
        setState(p.state);
        setLoading(false);
        setErrorMsg(null);
        setShareRevokedError(null);
      }
      if (p.theme && VALID_THEMES.includes(p.theme)) setTheme(p.theme);
      if (p.entries) setEntries(p.entries);
      if (p.reference) setReference(p.reference);
      if (p.consumptionGoals) setConsumptionGoals(p.consumptionGoals);
      if (p.appVersion) setAppVersion(p.appVersion);
      if (p.versionDate) setVersionDate(p.versionDate);
    };
    window.addEventListener('message', onMsg);
    const pingParent = () => {
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'ECODAN_PREVIEW_READY' }, window.location.origin);
        }
      } catch {
        // ignore
      }
    };
    pingParent();
    const retryTimer = window.setTimeout(pingParent, 200);
    const fallbackTimer = window.setTimeout(() => {
      if (!hydrated) void fetchState(false);
    }, 1500);
    return () => {
      window.removeEventListener('message', onMsg);
      window.clearTimeout(retryTimer);
      window.clearTimeout(fallbackTimer);
    };
  }, [isInsideMobilePreview, fetchState]);

  // Récupérer l'état du partage live côté propriétaire
  useEffect(() => {
    if (staticMode || sharedViewKey || window.location.hostname.endsWith('.github.io')) {
      return;
    }
    fetch('/api/share/status', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { enabled?: boolean; shareKey?: string | null } | null) => {
        if (data && 'shareKey' in data) {
          setOwnerShareKey(data.shareKey ?? null);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [authHeaders, sharedViewKey, staticMode]);

  useEffect(() => {
    if (shareRevokedError) return;
    const intervalMs = (state?.connection.pollingIntervalSec ?? 5) * 1000;
    const timer = setInterval(() => {
      void fetchState(false);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [fetchState, shareRevokedError, state?.connection.pollingIntervalSec]);

  const fetchZoneDayArchive = useCallback(
    async (ymd: string): Promise<DayZoneArchive> => {
      if (staticMode && state) {
        return buildSimulationDayArchive(state, ymd);
      }
      const res = await fetch(`/api/ecodan/day?date=${encodeURIComponent(ymd)}`, {
        headers: authHeaders(),
      });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (res.status === 404 || !ct.includes('json')) {
        if (state) return buildSimulationDayArchive(state, ymd);
        throw new Error('Historique indisponible');
      }
      const json = (await res.json()) as DayZoneArchive & { error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? `Erreur serveur (${res.status})`);
      }
      return json;
    },
    [authHeaders, state, staticMode]
  );

  const fetchZoneMultiDayHistory = useCallback(
    async (days = 7): Promise<DayZoneArchive[]> => {
      const parisToday = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const shiftYmdLocal = (baseYmd: string, delta: number) => {
        const [y, m, d] = baseYmd.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d + delta));
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
      };

      if (staticMode && state) {
        const list: DayZoneArchive[] = [];
        for (let i = days - 1; i >= 0; i--) {
          const ymd = shiftYmdLocal(parisToday, -i);
          if (i === 0 && state.zoneStats) {
            list.push({
              dayYmd: ymd,
              label: 'Aujourd’hui',
              hourlyHistory: state.hourlyHistory,
              zoneStats: state.zoneStats,
            });
          } else if (i === 1 && state.yesterdayZoneStats) {
            list.push({
              dayYmd: ymd,
              label: 'Hier',
              hourlyHistory: state.yesterdayHourlyHistory ?? [],
              zoneStats: state.yesterdayZoneStats,
            });
          } else {
            list.push(buildSimulationDayArchive(state, ymd));
          }
        }
        return list;
      }

      const res = await fetch(`/api/ecodan/zone-stats/history?days=${days}`, {
        headers: authHeaders(),
      });
      const json = (await res.json()) as { days?: DayZoneArchive[]; error?: string };
      if (!res.ok || !Array.isArray(json.days)) {
        throw new Error(json.error ?? `Erreur chargement historique (${res.status})`);
      }
      return json.days;
    },
    [authHeaders, state, staticMode]
  );

  // Vérification automatique des 7 derniers jours (dont J-1) lors de la connexion MELCloud
  const autoCheckedJ1Ref = useRef<string | null>(null);
  useEffect(() => {
    if (
      !state?.connection.connected ||
      state.connection.source === 'simulation' ||
      staticMode ||
      isReadOnlyViewer
    ) {
      return;
    }
    const yest = yesterdayIso();
    const checkToken = `${yest}|${state.connection.deviceId ?? 'default'}`;
    if (autoCheckedJ1Ref.current === checkToken) return;
    autoCheckedJ1Ref.current = checkToken;

    let cancelled = false;
    const runJ1Check = async () => {
      const candidates: string[] = [];
      for (let i = 0; i < 7; i++) {
        const iso = addDaysIso(yest, -i);
        const existing = entriesRef.current[iso];
        if (
          !existing ||
          existing.temp === null ||
          existing.pac_conso === null ||
          existing.pac_prod === null
        ) {
          candidates.push(iso);
        }
      }
      if (candidates.length === 0) return;

      const updatedDates: string[] = [];
      const nextMap: EntriesMap = { ...entriesRef.current };
      let j1Summary: string | null = null;
      let j1NeedsEdf = false;

      for (const iso of candidates) {
        if (cancelled) return;
        let archive: DayZoneArchive | null = null;
        try {
          archive = await fetchZoneDayArchive(iso);
        } catch {
          archive = null;
        }
        if (cancelled) return;

        const metrics = extractPacMetricsFromArchive(iso, archive, state);
        const existing = nextMap[iso] ?? createEmptyDayEntry();
        const next: DayEntry = { ...existing };
        const filledLabels: string[] = [];

        if (next.temp === null && metrics.temp !== null) {
          next.temp = metrics.temp;
          filledLabels.push(`T° ext ${metrics.temp.toFixed(1)} °C`);
        }
        if (next.pac_conso === null && metrics.pac_conso !== null) {
          next.pac_conso = metrics.pac_conso;
          filledLabels.push(`PAC conso ${metrics.pac_conso.toFixed(2)} kWh`);
        }
        if (next.pac_prod === null && metrics.pac_prod !== null) {
          next.pac_prod = metrics.pac_prod;
          filledLabels.push(`PAC prod ${metrics.pac_prod.toFixed(2)} kWh`);
        }
        if (next.cop_aff === null && metrics.cop_aff !== null) {
          next.cop_aff = metrics.cop_aff;
          filledLabels.push(`COP ${metrics.cop_aff.toFixed(2)}`);
        }
        if (!next.remarque && metrics.remarque) {
          next.remarque = metrics.remarque;
          filledLabels.push(metrics.remarque);
        }

        if (filledLabels.length > 0) {
          nextMap[iso] = next;
          updatedDates.push(iso);
          if (iso === yest) {
            j1Summary = filledLabels.join(', ');
            j1NeedsEdf = next.edf_kwh === null;
          }
          if (cloudUser?.emailVerified && db) {
            void saveDayEntryToCloud(cloudUser.uid, iso, next).catch(() => {
              // non-blocking
            });
          }
        }
      }

      if (updatedDates.length > 0 && !cancelled) {
        entriesRef.current = nextMap;
        setEntries(nextMap);
        setSuiviSelectedDate(yest);
        if (updatedDates.length === 1 && j1Summary) {
          setAutoPrefillNotice(
            `Vérification J-1 (${fmtDateFr(yest)}) : données MELCloud complétées automatiquement (${j1Summary}).${
              j1NeedsEdf ? ' Il ne reste qu’à saisir EDF kWh.' : ''
            }`
          );
        } else {
          setAutoPrefillNotice(
            `Synchronisation MELCloud : ${updatedDates.length} journée(s) récente(s) pré-remplie(s) jusqu’au ${fmtDateFr(yest)}.${
              j1NeedsEdf ? ' Pensez à compléter EDF kWh.' : ''
            }`
          );
        }
      }
    };

    void runJ1Check();
    return () => {
      cancelled = true;
    };
  }, [
    cloudUser,
    fetchZoneDayArchive,
    isReadOnlyViewer,
    state,
    staticMode,
  ]);

  const sendControl = async (cmd: ControlCommandPayload) => {
    if (staticMode || isReadOnlyViewer) {
      setErrorMsg('Mode lecture seule actif · commandes PAC verrouillées.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ecodan/control', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(cmd),
      });
      const json = (await res.json()) as EcodanState & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Commande refusée');
      setState(json);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de commande');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCurve = async (zoneId: 1 | 2, curve: CurvePoint[]) => {
    if (staticMode || isReadOnlyViewer) {
      setErrorMsg('Mode lecture seule actif · modification de courbe verrouillée.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ecodan/curve', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ zoneId, curve }),
      });
      const json = (await res.json()) as EcodanState & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Erreur courbe');
      setState(json);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTariff = async (config: Partial<TariffConfig>) => {
    if (isReadOnlyViewer) return;
    if (staticMode) {
      setState((prev) => {
        if (!prev) return prev;
        const next: EcodanState = {
          ...prev,
          tariff: { ...prev.tariff, ...config },
        };
        const updated = recalculateHistoryCosts(next);
        updated.zoneStats = buildSimulationZoneStats(updated, 'today');
        updated.yesterdayZoneStats = buildSimulationZoneStats(updated, 'yesterday');
        return updated;
      });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ecodan/tariff', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(config),
      });
      const json = (await res.json()) as EcodanState & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Erreur tarif');
      setState(json);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (ruleId: string, enabled: boolean) => {
    if (staticMode || isReadOnlyViewer) {
      setState((prev) =>
        prev
          ? {
              ...prev,
              rules: prev.rules.map((r) => (r.id === ruleId ? { ...r, enabled } : r)),
            }
          : prev
      );
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/ecodan/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ enabled }),
      });
      const json = (await res.json()) as EcodanState;
      if (res.ok) setState(json);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectMelcloud = async (payload: {
    platform: 'melcloud_home' | 'melcloud_classic';
    username?: string;
    password?: string;
    homeSessionToken?: string;
    rememberQuickConnect?: boolean;
  }): Promise<boolean> => {
    if (window.location.hostname.endsWith('.github.io')) {
      setConnectError(
        'Connexion directe impossible depuis un hébergement statique sans serveur relais. Démarrez le serveur local (npm run dev) pour connecter MELCloud Home.'
      );
      return false;
    }
    setSaving(true);
    setMelcloudConnecting(true);
    setConnectError(null);
    try {
      const res = await fetch('/api/melcloud/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: payload.platform,
          username: payload.username,
          password: payload.password,
          homeSessionToken: payload.homeSessionToken,
        }),
      });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (res.status === 404 || !ct.includes('json')) {
        throw new Error(
          'Serveur relais /api/melcloud/connect inaccessible (vérifiez que le serveur Node est bien démarré puis réessayez).'
        );
      }
      const json = (await res.json()) as {
        sessionToken?: string;
        state?: EcodanState;
        error?: string;
      };
      if (!res.ok || !json.sessionToken || !json.state) {
        throw new Error(json.error ?? 'Connexion MELCloud impossible');
      }
      try {
        window.localStorage.setItem(SESSION_STORAGE_KEY, json.sessionToken);
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, json.sessionToken);
      } catch {
        // ignore
      }
      if (payload.rememberQuickConnect && payload.username && payload.password) {
        const stored = await saveQuickMelcloudVault({
          platform: payload.platform,
          username: payload.username,
          password: payload.password,
        });
        if (stored) {
          setHasQuickMelcloud(true);
        }
      }
      setStaticMode(false);
      setSessionToken(json.sessionToken);
      setOwnerShareKey(null);
      setState(json.state);
      // Toujours revenir sur le Tableau de bord après connexion MELCloud
      setActiveTab('dashboard');
      return true;
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Erreur d’authentification');
      return false;
    } finally {
      setSaving(false);
      setMelcloudConnecting(false);
    }
  };

  const handleQuickConnectMelcloud = async () => {
    if (isReadOnlyViewer || quickConnecting || saving) return;
    setQuickConnecting(true);
    try {
      const creds = await loadQuickMelcloudVault();
      if (!creds) {
        setActiveTab('connection');
        showSuiviToast(
          'ok',
          'Connectez-vous une fois ci-dessous avec « Connexion rapide en 1 clic » cochée pour activer la connexion directe.'
        );
        return;
      }
      const ok = await handleConnectMelcloud({
        platform: creds.platform,
        username: creds.username,
        password: creds.password,
        rememberQuickConnect: true,
      });
      if (ok) {
        showSuiviToast('ok', 'Connexion directe MELCloud réussie.');
      } else {
        await clearQuickMelcloudVault();
        setHasQuickMelcloud(false);
        setActiveTab('connection');
      }
    } finally {
      setQuickConnecting(false);
    }
  };

  const handleClearQuickMelcloud = async () => {
    await clearQuickMelcloudVault();
    setHasQuickMelcloud(false);
    showSuiviToast('ok', 'Connexion rapide MELCloud supprimée de cet appareil.');
  };

  const handleDisconnectMelcloud = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/melcloud/disconnect', {
        method: 'POST',
        headers: authHeaders(),
      });
      const json = (await res.json()) as EcodanState;
      try {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      setSessionToken(null);
      setOwnerShareKey(null);
      autoCheckedJ1Ref.current = null;
      setState(json);
    } finally {
      setSaving(false);
    }
  };

  // --- Suivi PAC V1.5 Handlers (Local-First + Firebase optionnel + Excel local) ---
  const model = useMemo(() => buildModel(reference, entries), [reference, entries]);

  const derivedTtc = useMemo(
    () => deriveRealTtcTariff(entries, reference.params.abo || 0.96, 0.1846),
    [entries, reference.params.abo]
  );

  const handleToggleAutoWriteExcel = (enabled: boolean) => {
    setAutoWriteExcel(enabled);
    try {
      window.localStorage.setItem(STORAGE_AUTO_EXCEL, enabled ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const handleSaveDay = async (iso: string, entry: DayEntry): Promise<boolean> => {
    if (isReadOnlyViewer) return false;
    const nextEntries = {
      ...entriesRef.current,
      [iso]: entry,
    };
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    if (cloudUser?.emailVerified && db) {
      try {
        await saveDayEntryToCloud(cloudUser.uid, iso, entry);
      } catch (err) {
        showSuiviToast(
          'err',
          err instanceof Error
            ? `Sauvegardé en local (échec Cloud : ${err.message})`
            : 'Sauvegardé en local (échec Cloud).'
        );
      }
    }
    return true;
  };

  const handleWriteToLinkedExcel = async (opts?: {
    forcePick?: boolean;
    onlyDate?: string;
  }): Promise<boolean> => {
    if (isReadOnlyViewer) return false;
    setWritingExcel(true);
    try {
      const res = await writeEntriesToLinkedExcel(entriesRef.current, {
        forcePick: opts?.forcePick,
        onlyDates: opts?.onlyDate ? [opts.onlyDate] : undefined,
      });
      setLinkedExcelName(res.fileName);
      if (res.writtenCount === 0 && res.notFoundDates.length > 0) {
        showSuiviToast(
          'err',
          `Aucune date correspondante trouvée dans « ${res.fileName} » (${res.notFoundDates.slice(0, 3).join(', ')}).`
        );
        return false;
      }
      const extra =
        res.notFoundDates.length > 0
          ? ` (${res.notFoundDates.length} date(s) hors plage du classeur)`
          : '';
      showSuiviToast(
        'ok',
        `${res.writtenCount} journée(s) écrite(s) directement dans « ${res.fileName} »${extra}.`
      );
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      showSuiviToast(
        'err',
        err instanceof Error ? err.message : 'Impossible d’écrire dans le fichier Excel.'
      );
      return false;
    } finally {
      setWritingExcel(false);
    }
  };

  const handlePatchExcelFile = async (file: File): Promise<boolean> => {
    if (isReadOnlyViewer) return false;
    setWritingExcel(true);
    try {
      const res = await patchAndDownloadExcelFile(file, entriesRef.current);
      if (res.writtenCount === 0 && res.notFoundDates.length > 0) {
        showSuiviToast('err', `Aucune date correspondante trouvée dans « ${res.fileName} ».`);
        return false;
      }
      showSuiviToast(
        'ok',
        `« ${res.fileName} » mis à jour (${res.writtenCount} journée(s)) et téléchargé avec vos formules et graphiques.`
      );
      return true;
    } catch (err) {
      showSuiviToast(
        'err',
        err instanceof Error ? err.message : 'Impossible de mettre à jour le fichier Excel.'
      );
      return false;
    } finally {
      setWritingExcel(false);
    }
  };

  const handleSaveBoth = async (
    iso: string,
    entry: DayEntry
  ): Promise<{ localOk: boolean; excelOk: boolean }> => {
    if (isReadOnlyViewer) return { localOk: false, excelOk: false };
    const localOk = await handleSaveDay(iso, entry);

    if (!window.showOpenFilePicker) {
      if (localOk) {
        showSuiviToast(
          'ok',
          'Enregistré dans l’application. Utilisez « Mettre à jour Suivi_PAC.xlsx » pour compléter votre fichier local.'
        );
      }
      return { localOk, excelOk: false };
    }

    const excelOk = await handleWriteToLinkedExcel({ onlyDate: iso });
    return { localOk, excelOk };
  };

  const handleDeleteDay = (iso: string) => {
    if (isReadOnlyViewer) return;
    const next = { ...entriesRef.current };
    delete next[iso];
    entriesRef.current = next;
    setEntries(next);
    if (cloudUser?.emailVerified && db) {
      void deleteDayEntryFromCloud(cloudUser.uid, iso).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec suppression Cloud.');
      });
    }
  };

  const handleImportExcel = (
    importedRef: ReferenceData,
    importedEntries: EntriesMap,
    overwrite: boolean
  ) => {
    if (isReadOnlyViewer) return;
    const merged = mergeEntries(entriesRef.current, importedEntries, overwrite);
    referenceRef.current = importedRef;
    entriesRef.current = merged;
    setReference(importedRef);
    setEntries(merged);
    const latest = getLatestEnteredDate(merged);
    if (latest) setSuiviSelectedDate(latest);

    if (cloudUser?.emailVerified && db) {
      void Promise.all([
        saveReferenceToCloud(cloudUser.uid, importedRef),
        batchUpsertEntriesToCloud(cloudUser.uid, merged),
      ]).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec synchro Excel Cloud.');
      });
    }
  };

  const handleImportJson = (incoming: EntriesMap, overwrite: boolean) => {
    if (isReadOnlyViewer) return;
    const merged = mergeEntries(entriesRef.current, incoming, overwrite);
    entriesRef.current = merged;
    setEntries(merged);
    if (cloudUser?.emailVerified && db) {
      void batchUpsertEntriesToCloud(cloudUser.uid, merged).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec synchro JSON Cloud.');
      });
    }
  };

  const handleUpdateParams = (params: Params) => {
    if (isReadOnlyViewer) return;
    const nextRef: ReferenceData = { ...referenceRef.current, params };
    referenceRef.current = nextRef;
    setReference(nextRef);
    if (cloudUser?.emailVerified && db) {
      void saveReferenceToCloud(cloudUser.uid, nextRef).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec sauvegarde paramètres Cloud.');
      });
    }
  };

  const handleUpdateYearN1 = (year_n1: YearN1 | null) => {
    if (isReadOnlyViewer) return;
    const nextRef: ReferenceData = { ...referenceRef.current, year_n1 };
    referenceRef.current = nextRef;
    setReference(nextRef);
    if (cloudUser?.emailVerified && db) {
      void saveReferenceToCloud(cloudUser.uid, nextRef).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec sauvegarde N-1 Cloud.');
      });
    }
  };

  const handleUpdateConsumptionGoals = (nextGoals: ConsumptionGoals) => {
    if (isReadOnlyViewer) return;
    goalsRef.current = nextGoals;
    setConsumptionGoals(nextGoals);
    if (cloudUser?.emailVerified && db) {
      void saveGoalsToCloud(cloudUser.uid, nextGoals).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec sauvegarde objectifs Cloud.');
      });
    }
  };

  const handleResetDefaultData = () => {
    if (isReadOnlyViewer) return;
    const previousDates = Object.keys(entriesRef.current);
    entriesRef.current = INITIAL_ENTRIES;
    referenceRef.current = EMPTY_REFERENCE;
    setEntries(INITIAL_ENTRIES);
    setReference(EMPTY_REFERENCE);
    if (cloudUser?.emailVerified && db) {
      void Promise.all([
        replaceEntriesInCloud(cloudUser.uid, INITIAL_ENTRIES, previousDates),
        saveReferenceToCloud(cloudUser.uid, EMPTY_REFERENCE),
      ]).catch((err) => {
        showSuiviToast('err', err instanceof Error ? err.message : 'Échec réinitialisation Cloud.');
      });
    }
  };

  const handleDownloadMobile = () => {
    const bundle = generateMobileHtml(model);
    downloadBlob(new Blob([bundle.html], { type: 'text/html;charset=utf-8' }), 'index.html');
    downloadBlob(
      new Blob([bundle.dataJson], { type: 'application/json;charset=utf-8' }),
      'data.json'
    );
    showSuiviToast('ok', 'Page mobile hors-ligne générée (index.html et data.json).');
  };

  const handleApplyCalibratedTtc = async (rateTtc: number) => {
    if (isReadOnlyViewer) return;
    const nextAbo = derivedTtc.autoCalibratedBoth
      ? derivedTtc.aboDailyTtc
      : referenceRef.current.params.abo;
    handleUpdateParams({
      ...referenceRef.current.params,
      pe: rateTtc,
      abo: nextAbo,
    });
    await handleSaveTariff({ plan: 'base', basePriceEur: rateTtc });
    showSuiviToast(
      'ok',
      `Tarif réel (${rateTtc.toFixed(4)} €/kWh + abo ${nextAbo.toFixed(2)} €/j) synchronisé dans Suivi PAC et Cockpit Ecodan.`
    );
  };

  const handlePrefillFromMelcloud = async (
    iso: string
  ): Promise<{ ok: boolean; message: string; entry?: DayEntry }> => {
    if (isReadOnlyViewer) {
      return { ok: false, message: 'Lecture seule active.' };
    }
    try {
      const archive = await fetchZoneDayArchive(iso);
      const metrics = extractPacMetricsFromArchive(iso, archive, state);
      const existing = entriesRef.current[iso] ?? createEmptyDayEntry();
      const next: DayEntry = { ...existing };
      const updated: string[] = [];

      if (metrics.temp !== null) {
        next.temp = metrics.temp;
        updated.push(`T° ext ${metrics.temp.toFixed(1)} °C`);
      }
      if (metrics.pac_conso !== null) {
        next.pac_conso = metrics.pac_conso;
        updated.push(`PAC conso ${metrics.pac_conso.toFixed(2)} kWh`);
      }
      if (metrics.pac_prod !== null) {
        next.pac_prod = metrics.pac_prod;
        updated.push(`PAC prod ${metrics.pac_prod.toFixed(2)} kWh`);
      }
      if (metrics.cop_aff !== null) {
        next.cop_aff = metrics.cop_aff;
        updated.push(`COP ${metrics.cop_aff.toFixed(2)}`);
      }
      if (!next.remarque && metrics.remarque) {
        next.remarque = metrics.remarque;
        updated.push(metrics.remarque);
      }

      if (updated.length === 0) {
        const msg = `Aucune mesure MELCloud exploitable trouvée pour le ${fmtDateFr(iso)}.`;
        showSuiviToast('err', msg);
        return { ok: false, message: msg };
      }

      await handleSaveDay(iso, next);
      const msg = `Pré-rempli le ${fmtDateFr(iso)} : ${updated.join(' · ')}.`;
      showSuiviToast('ok', msg);
      return {
        ok: true,
        message: msg,
        entry: next,
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Impossible de récupérer les données du ${fmtDateFr(iso)}.`;
      showSuiviToast('err', msg);
      return {
        ok: false,
        message: msg,
      };
    }
  };

  const handleBackfillMissingFromMelcloud = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    if (isReadOnlyViewer) {
      return { ok: false, message: 'Lecture seule active.' };
    }
    if (!state?.connection.connected || state.connection.source === 'simulation') {
      return {
        ok: false,
        message: 'Connectez d’abord votre compte MELCloud Home pour récupérer vos vraies journées.',
      };
    }

    const yest = yesterdayIso();
    const latest = getLatestEnteredDate(entriesRef.current);
    const maxStart = addDaysIso(yest, -29);
    const desiredStart = latest ? addDaysIso(latest, 1) : maxStart;
    const startIso = diffDaysIso(maxStart, desiredStart) > 0 ? desiredStart : maxStart;

    const targets: string[] = [];
    let cursor = startIso;
    while (diffDaysIso(cursor, yest) >= 0 && targets.length < 30) {
      const existing = entriesRef.current[cursor];
      if (
        !existing ||
        existing.temp === null ||
        existing.pac_conso === null ||
        existing.pac_prod === null
      ) {
        targets.push(cursor);
      }
      cursor = addDaysIso(cursor, 1);
    }

    if (targets.length === 0) {
      return {
        ok: true,
        message: `Le journal est déjà à jour jusqu’au ${fmtDateFr(yest)}.`,
      };
    }

    let filledCount = 0;
    const nextMap: EntriesMap = { ...entriesRef.current };
    const changedEntries: EntriesMap = {};

    for (let i = 0; i < targets.length; i += 2) {
      const chunk = targets.slice(i, i + 2);
      const archives = await Promise.all(
        chunk.map(async (iso) => {
          try {
            return { iso, archive: await fetchZoneDayArchive(iso) };
          } catch {
            return { iso, archive: null };
          }
        })
      );
      for (const { iso, archive } of archives) {
        const metrics = extractPacMetricsFromArchive(iso, archive, state);
        const existing = nextMap[iso] ?? createEmptyDayEntry();
        const next: DayEntry = { ...existing };
        let changed = false;

        if (next.temp === null && metrics.temp !== null) {
          next.temp = metrics.temp;
          changed = true;
        }
        if (next.pac_conso === null && metrics.pac_conso !== null) {
          next.pac_conso = metrics.pac_conso;
          changed = true;
        }
        if (next.pac_prod === null && metrics.pac_prod !== null) {
          next.pac_prod = metrics.pac_prod;
          changed = true;
        }
        if (next.cop_aff === null && metrics.cop_aff !== null) {
          next.cop_aff = metrics.cop_aff;
          changed = true;
        }
        if (!next.remarque && metrics.remarque) {
          next.remarque = metrics.remarque;
          changed = true;
        }
        if (changed) {
          nextMap[iso] = next;
          changedEntries[iso] = next;
          filledCount++;
        }
      }
    }

    if (filledCount === 0) {
      return {
        ok: false,
        message: `Aucune nouvelle mesure MELCloud récupérable entre le ${fmtDateFr(startIso)} et le ${fmtDateFr(yest)}.`,
      };
    }

    entriesRef.current = nextMap;
    setEntries(nextMap);
    setSuiviSelectedDate(yest);
    if (cloudUser?.emailVerified && db) {
      void batchUpsertEntriesToCloud(cloudUser.uid, changedEntries).catch(() => {
        // non-blocking
      });
    }
    return {
      ok: true,
      message: `${filledCount} journée(s) récupérée(s) depuis MELCloud Home jusqu’au ${fmtDateFr(yest)}.`,
    };
  };

  const handleSaveEnedisConfig = (cfg: EnedisGatewayConfig) => {
    enedisConfigRef.current = cfg;
    setEnedisConfig(cfg);
    saveEnedisConfig(cfg);
    if (cloudUser?.emailVerified && db && isEnedisConfigured(cfg)) {
      void saveEnedisSecretToCloud(cloudUser.uid, cfg)
        .then(() => setCloudEnedisBackedUp(true))
        .catch((err) => {
          showSuiviToast(
            'err',
            err instanceof Error
              ? `Sauvegardé en local (échec coffre Cloud : ${err.message})`
              : 'Sauvegardé en local (échec coffre Cloud).'
          );
        });
    }
  };

  const handleDeleteEnedisCloud = async () => {
    if (!cloudUser?.emailVerified || !db) return;
    try {
      await deleteEnedisSecretFromCloud(cloudUser.uid);
      setCloudEnedisBackedUp(false);
      showSuiviToast('ok', 'Copie chiffrée du jeton Enedis supprimée du Cloud Firebase.');
    } catch (err) {
      showSuiviToast(
        'err',
        err instanceof Error ? err.message : 'Impossible de supprimer la copie Cloud Enedis.'
      );
    }
  };

  const handleApplyEnedisPoints = async (
    points: EnedisDailyPoint[],
    options?: { overwriteExisting?: boolean }
  ): Promise<number> => {
    if (isReadOnlyViewer || points.length === 0) return 0;
    const overwrite = Boolean(options?.overwriteExisting);
    const pe = referenceRef.current.params.pe;
    const abo = referenceRef.current.params.abo;
    const nextMap: EntriesMap = { ...entriesRef.current };
    const changed: EntriesMap = {};
    let updatedCount = 0;

    for (const pt of points) {
      const existing = nextMap[pt.date] ?? createEmptyDayEntry();
      const next: DayEntry = { ...existing };
      let rowChanged = false;
      const calcEur = computeEdfTtcFromKwh(pt.kwh, pe, abo);

      if (overwrite || next.edf_kwh === null) {
        if (next.edf_kwh !== pt.kwh) {
          next.edf_kwh = pt.kwh;
          rowChanged = true;
        }
      }
      if (overwrite || next.edf_eur === null) {
        if (next.edf_eur !== calcEur) {
          next.edf_eur = calcEur;
          rowChanged = true;
        }
      }
      if (rowChanged) {
        nextMap[pt.date] = next;
        changed[pt.date] = next;
        updatedCount++;
      }
    }

    if (updatedCount > 0) {
      entriesRef.current = nextMap;
      setEntries(nextMap);
      if (cloudUser?.emailVerified && db) {
        void batchUpsertEntriesToCloud(cloudUser.uid, changed).catch(() => {
          // non-blocking
        });
      }
    }
    return updatedCount;
  };

  const handlePrefillFromEnedis = async (
    iso: string
  ): Promise<{ ok: boolean; message: string; entry?: DayEntry }> => {
    if (isReadOnlyViewer) {
      return { ok: false, message: 'Lecture seule active.' };
    }
    const cfg = enedisConfigRef.current;
    if (!isEnedisConfigured(cfg)) {
      const msg = 'Configurez votre PRM et jeton Enedis dans « Excel & Réglages ».';
      showSuiviToast('err', msg);
      return { ok: false, message: msg };
    }
    const curToday = todayIso();
    if (iso >= curToday) {
      const msg = `Les données Enedis du ${fmtDateFr(iso)} ne sont pas encore disponibles (publication le lendemain matin). Utilisez « Hier (J-1) » pour la veille.`;
      showSuiviToast('err', msg);
      return { ok: false, message: msg };
    }
    try {
      // Fenêtre de 7 jours jusqu'à `iso` pour éviter un 404 sur requête mono-jour et connaître le dernier jour publié
      const lookbackStart = addDaysIso(iso, -6);
      const res = await fetchEnedisDaily({
        provider: cfg.provider,
        prm: cfg.prm,
        token: cfg.token,
        startDate: lookbackStart,
        endDate: iso,
      });
      const pt = res.points.find((p) => p.date === iso);
      if (!pt) {
        const latestPt = res.points.length > 0 ? res.points[res.points.length - 1] : null;
        const msg = latestPt
          ? `Enedis n’a pas encore publié le ${fmtDateFr(iso)} (dernière journée disponible : ${fmtDateFr(
              latestPt.date
            )} — ${latestPt.kwh.toFixed(2).replace('.', ',')} kWh). Réessayez un peu plus tard dans la matinée.`
          : `Aucune donnée Enedis publiée pour le ${fmtDateFr(iso)} (les données J-1 arrivent généralement dans la matinée).`;
        showSuiviToast('err', msg);
        return { ok: false, message: msg };
      }
      const pe = referenceRef.current.params.pe;
      const abo = referenceRef.current.params.abo;
      const calcEur = computeEdfTtcFromKwh(pt.kwh, pe, abo);
      const existing = entriesRef.current[iso] ?? createEmptyDayEntry();
      const next: DayEntry = {
        ...existing,
        edf_kwh: pt.kwh,
        edf_eur: calcEur,
      };
      await handleSaveDay(iso, next);
      const msg = `Enedis (${fmtDateFr(iso)}) : ${pt.kwh.toFixed(2).replace('.', ',')} kWh · ${calcEur
        .toFixed(2)
        .replace('.', ',')} € TTC estimés (${pe.toFixed(4)} €/kWh + ${abo.toFixed(2)} €/j).`;
      showSuiviToast('ok', msg);
      return {
        ok: true,
        message: msg,
        entry: next,
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Impossible de contacter la passerelle Enedis pour le ${fmtDateFr(iso)}.`;
      showSuiviToast('err', msg);
      return {
        ok: false,
        message: msg,
      };
    }
  };

  // --- Firebase Cloud optionnel ---
  const handleConnectCloud = async () => {
    if (!auth) return;
    setCloudError(null);
    setCloudSyncing(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setCloudError(msg);
      showSuiviToast('err', msg);
      setCloudSyncing(false);
    }
  };

  const handleDisconnectCloud = async () => {
    if (!auth) return;
    await signOut(auth);
    setCloudError(null);
  };

  const handlePushLocalToCloud = async () => {
    if (!cloudUser?.emailVerified || !db) return;
    setCloudSyncing(true);
    setCloudError(null);
    try {
      const tasks: Promise<void>[] = [
        saveReferenceToCloud(cloudUser.uid, referenceRef.current),
        saveGoalsToCloud(cloudUser.uid, goalsRef.current),
        batchUpsertEntriesToCloud(cloudUser.uid, entriesRef.current),
      ];
      if (isEnedisConfigured(enedisConfigRef.current)) {
        tasks.push(
          saveEnedisSecretToCloud(cloudUser.uid, enedisConfigRef.current).then(() => {
            setCloudEnedisBackedUp(true);
          })
        );
      }
      await Promise.all(tasks);
      showSuiviToast('ok', 'Données locales (y compris coffre Enedis) envoyées vers le Cloud Firebase.');
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Erreur d’envoi vers le Cloud.');
    } finally {
      setCloudSyncing(false);
    }
  };

  // --- Partage Live QR Code ---
  const handleEnableLiveShare = async (): Promise<string | null> => {
    if (staticMode || sharedViewKey) return null;
    try {
      const res = await fetch('/api/share/enable', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = (await res.json()) as { shareKey?: string | null; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Activation partage impossible');
      setOwnerShareKey(data.shareKey ?? null);
      return data.shareKey ?? null;
    } catch (err) {
      showSuiviToast('err', err instanceof Error ? err.message : 'Erreur activation partage.');
      return null;
    }
  };

  const handleRevokeLiveShare = async () => {
    if (staticMode || sharedViewKey) return;
    try {
      await fetch('/api/share/revoke', {
        method: 'POST',
        headers: authHeaders(),
      });
      setOwnerShareKey(null);
    } catch {
      // ignore
    }
  };

  const visibleNavGroups = useMemo(() => {
    if (!isReadOnlyViewer) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.id !== 'connection' &&
          item.id !== 'suivi_settings' &&
          item.id !== 'share'
      ),
    })).filter((g) => g.items.length > 0);
  }, [isReadOnlyViewer]);

  const cycleTheme = () => {
    setTheme((prev) => {
      const idx = VALID_THEMES.indexOf(prev);
      return VALID_THEMES[(idx + 1) % VALID_THEMES.length];
    });
  };

  const activeNavTitle =
    ALL_NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Tableau de bord';

  const nowRef = state?.connection.lastSyncAt ? new Date(state.connection.lastSyncAt) : new Date();
  const parisFullDate = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(nowRef);
  const parisCompactDate = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(nowRef);

  if (shareRevokedError) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6 theme-shell">
        <div className="w-full max-w-md bg-white border border-red-200 rounded-2xl p-6 space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Lien de partage expiré ou révoqué</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{shareRevokedError}</p>
          <a
            href={window.location.pathname}
            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Ouvrir l’application locale
          </a>
        </div>
      </div>
    );
  }

  if (loading && !state) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6 theme-shell">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="h-5 w-44 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
          <div className="h-4 w-3/4 bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  // Mode Light (Tableau de bord visuel mobile uniquement)
  if (effectiveShareMode === 'light' && state) {
    return (
      <div className="relative">
        {sharePreviewMode === 'light' && (
          <div className="bg-slate-900 text-white px-4 py-2 text-xs flex items-center justify-between gap-3">
            <span className="font-medium">
              Aperçu Version Light (mobile) — ce que voit votre femme via le QR code Light
            </span>
            <button
              type="button"
              onClick={() => {
                setSharePreviewMode(null);
                setActiveTab('share');
              }}
              className="rounded-md bg-white/15 hover:bg-white/25 px-3 py-1 font-semibold transition-colors whitespace-nowrap"
            >
              Revenir au Cockpit
            </button>
          </div>
        )}
        <LightDashboardView
          state={state}
          suiviModel={model}
          theme={theme}
          onCycleTheme={cycleTheme}
          onRefresh={() => void fetchState(true)}
          syncing={syncing}
          onOpenFullVersion={() => {
            if (sharePreviewMode === 'light') {
              setSharePreviewMode(null);
              setActiveTab('dashboard');
            } else {
              setUrlShareMode('full');
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex theme-shell">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="px-4 py-3 flex items-center justify-between gap-2.5 border-b border-slate-200">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('dashboard');
            }}
            className="flex items-center gap-2.5 min-w-0"
          >
            <BrandHeatLogo />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                  PAC Cockpit
                </span>
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-700 shrink-0">
                  {appVersion}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                {versionDate}
              </div>
            </div>
          </a>
        </div>

        <nav
          aria-label="Navigation principale"
          className="flex-1 px-3 py-3.5 space-y-3 overflow-y-auto"
        >
          <button
            type="button"
            data-active={activeTab === DASHBOARD_ITEM.id ? 'true' : 'false'}
            onClick={() => setActiveTab(DASHBOARD_ITEM.id)}
            className="sidebar-dashboard-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors"
          >
            <Home className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight truncate">
                {DASHBOARD_ITEM.label}
              </div>
              <div className="text-[11px] opacity-75 leading-tight mt-0.5 truncate">
                {DASHBOARD_ITEM.subtitle}
              </div>
            </div>
          </button>

          <div className="space-y-3">
            {visibleNavGroups.map((group) => (
              <div
                key={group.key}
                className={`sidebar-group-card sidebar-group-${group.key} rounded-xl p-2 space-y-1`}
              >
                <div className="sidebar-group-heading px-2.5 pt-0.5 pb-1 text-[10px] font-bold uppercase tracking-wider">
                  {group.heading}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-active={active ? 'true' : 'false'}
                      onClick={() => setActiveTab(item.id)}
                      className="sidebar-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
                {group.key === 'meta' && !isInsideMobilePreview && (
                  <button
                    type="button"
                    data-active={mobilePreviewOpen ? 'true' : 'false'}
                    onClick={() => {
                      setMobilePreviewKind('app');
                      setMobilePreviewOpen(true);
                    }}
                    className="sidebar-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span className="truncate">Aperçu smartphone</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </nav>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-68 max-w-[84vw] bg-white border-r border-slate-200 flex flex-col z-10">
            <div className="px-4 py-3 flex items-center justify-between border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <BrandHeatLogo />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                      PAC Cockpit
                    </span>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-700">
                      {appVersion}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                    {versionDate}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fermer le menu"
                onClick={() => setMobileNavOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-3 overflow-y-auto">
              <button
                type="button"
                data-active={activeTab === DASHBOARD_ITEM.id ? 'true' : 'false'}
                onClick={() => {
                  setActiveTab(DASHBOARD_ITEM.id);
                  setMobileNavOpen(false);
                }}
                className="sidebar-dashboard-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors"
              >
                <Home className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold leading-tight truncate">
                    {DASHBOARD_ITEM.label}
                  </div>
                  <div className="text-[11px] opacity-75 leading-tight mt-0.5 truncate">
                    {DASHBOARD_ITEM.subtitle}
                  </div>
                </div>
              </button>

              <div className="space-y-3">
                {visibleNavGroups.map((group) => (
                  <div
                    key={group.key}
                    className={`sidebar-group-card sidebar-group-${group.key} rounded-xl p-2 space-y-1`}
                  >
                    <div className="sidebar-group-heading px-2.5 pt-0.5 pb-1 text-[10px] font-bold uppercase tracking-wider">
                      {group.heading}
                    </div>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-active={active ? 'true' : 'false'}
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileNavOpen(false);
                          }}
                          className="sidebar-nav-item w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          {/* Mobile Header (< 640px): 2 clean non-overlapping rows */}
          <div className="sm:hidden px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  aria-label="Ouvrir le menu"
                  onClick={() => setMobileNavOpen(true)}
                  className="p-1.5 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <span className="text-[15px] font-semibold text-slate-900 truncate">
                  {activeNavTitle}
                </span>
              </div>

              {state && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label="Actualiser les données"
                    onClick={() => void fetchState(true)}
                    disabled={syncing}
                    className="inline-flex items-center justify-center w-9 h-9 text-sky-800 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-lg transition-colors shrink-0"
                  >
                    <RefreshCw
                      strokeWidth={2.25}
                      className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
                    />
                  </button>
                  {!isReadOnlyViewer && (
                    <button
                      type="button"
                      disabled={state.readOnlyMode || saving}
                      title={state.readOnlyMode ? 'Désactivé en mode lecture seule' : undefined}
                      onClick={() => void sendControl({ power: !state.power })}
                      className={`inline-flex items-center gap-1 h-9 px-2.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        state.readOnlyMode
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                          : state.power
                          ? 'bg-slate-900 text-white hover:bg-slate-800'
                          : 'bg-sky-600 text-white hover:bg-sky-700'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5 shrink-0" />
                      <span>PAC</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 min-w-0">
              <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center gap-1.5 min-w-0 truncate">
                <span className="shrink-0">{parisCompactDate}</span>
                {state && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-sky-700 shrink-0">
                      T° ext {state.telemetry.outdoorTemp.toFixed(1)} °C
                    </span>
                  </>
                )}
              </div>

              {state && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <ConnectionChainBadge
                    connected={state.connection.connected && state.connection.source !== 'simulation'}
                    connecting={quickConnecting || melcloudConnecting}
                  />
                  {!isReadOnlyViewer && (
                    <button
                      type="button"
                      disabled={quickConnecting || melcloudConnecting || saving}
                      onClick={() => {
                        const isLive =
                          state.connection.connected && state.connection.source !== 'simulation';
                        if (isLive) {
                          setActiveTab('connection');
                        } else {
                          void handleQuickConnectMelcloud();
                        }
                      }}
                      aria-label={
                        state.connection.connected && state.connection.source !== 'simulation'
                          ? 'Compte MELCloud'
                          : 'Connexion MELCloud'
                      }
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors shrink-0 disabled:opacity-75 ${
                        state.connection.connected && state.connection.source !== 'simulation'
                          ? activeTab === 'connection'
                            ? 'bg-sky-700 text-white'
                            : 'bg-sky-600 text-white hover:bg-sky-700'
                          : activeTab === 'connection'
                          ? 'bg-amber-950 text-white'
                          : 'bg-amber-900 text-white hover:bg-amber-800'
                      }`}
                    >
                      {!(
                        state.connection.connected && state.connection.source !== 'simulation'
                      ) && hasQuickMelcloud ? (
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                  )}
                  {!isReadOnlyViewer && (
                    <button
                      type="button"
                      onClick={() => setUpdateModalOpen(true)}
                      aria-label={`Vérifier les mises à jour (${appVersion})`}
                      className="inline-flex items-center justify-center w-8 h-8 text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors shrink-0"
                    >
                      <ArrowDownCircle className="w-3.5 h-3.5 text-sky-600" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Tablet & Desktop Header (>= 640px): single crisp row */}
          <div className="hidden sm:flex h-16 px-6 lg:px-8 items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <button
                type="button"
                aria-label="Ouvrir le menu"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm text-slate-500">
                  <span className="hidden xl:inline whitespace-nowrap">PAC Cockpit</span>
                  <span className="hidden xl:inline" aria-hidden="true">/</span>
                  <span className="font-semibold text-slate-900 truncate">{activeNavTitle}</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center gap-1.5 whitespace-nowrap">
                  <span className="xl:hidden">{parisCompactDate}</span>
                  <span className="hidden xl:inline capitalize">{parisFullDate}</span>
                  {state && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-sky-700 shrink-0">
                        T° ext {state.telemetry.outdoorTemp.toFixed(1)} °C
                      </span>
                      <span className="hidden 2xl:inline" aria-hidden="true">·</span>
                      <span className="hidden 2xl:inline shrink-0">
                        {state.tariff.plan === 'base'
                          ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €)`
                          : state.tariff.currentIsOffPeak
                          ? 'HC'
                          : 'HP'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {state && (
                <div className="flex items-center gap-2.5 pl-2 shrink-0">
                  <ConnectionChainBadge
                    connected={state.connection.connected && state.connection.source !== 'simulation'}
                    connecting={quickConnecting || melcloudConnecting}
                  />
                  {!isReadOnlyViewer && (
                    <button
                      type="button"
                      disabled={quickConnecting || melcloudConnecting || saving}
                      onClick={() => {
                        const isLive =
                          state.connection.connected && state.connection.source !== 'simulation';
                        if (isLive) {
                          setActiveTab('connection');
                        } else {
                          void handleQuickConnectMelcloud();
                        }
                      }}
                      title={
                        state.connection.connected && state.connection.source !== 'simulation'
                          ? 'Gérer le compte MELCloud'
                          : hasQuickMelcloud
                          ? 'Connexion directe en 1 clic à MELCloud'
                          : 'Connecter votre compte MELCloud'
                      }
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-75 ${
                        state.connection.connected && state.connection.source !== 'simulation'
                          ? activeTab === 'connection'
                            ? 'bg-sky-700 text-white'
                            : 'bg-sky-600 text-white hover:bg-sky-700'
                          : activeTab === 'connection'
                          ? 'bg-amber-950 text-white'
                          : 'bg-amber-900 text-white hover:bg-amber-800'
                      }`}
                    >
                      {!(
                        state.connection.connected && state.connection.source !== 'simulation'
                      ) && hasQuickMelcloud ? (
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="hidden md:inline">
                        {quickConnecting || melcloudConnecting
                          ? 'Connexion…'
                          : state.connection.connected && state.connection.source !== 'simulation'
                          ? 'Compte MELCloud'
                          : hasQuickMelcloud
                          ? 'Connexion directe MELCloud'
                          : 'Connexion MELCloud'}
                      </span>
                      <span className="md:hidden sr-only">
                        {quickConnecting || melcloudConnecting
                          ? 'Connexion en cours…'
                          : state.connection.connected && state.connection.source !== 'simulation'
                          ? 'Compte MELCloud'
                          : 'Connexion MELCloud'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {state && (
              <div className="flex items-center gap-2.5 shrink-0">
                {!isReadOnlyViewer && (
                  <button
                    type="button"
                    onClick={() => setUpdateModalOpen(true)}
                    title={`Vérifier les mises à jour (${appVersion})`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <ArrowDownCircle className="w-3.5 h-3.5 text-sky-600" />
                    <span>MàJ</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Actualiser les données"
                  onClick={() => void fetchState(true)}
                  disabled={syncing}
                  className="inline-flex items-center justify-center gap-2 h-10 px-3.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    strokeWidth={2.25}
                    className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
                  />
                  <span>Actualiser</span>
                </button>
                {!isReadOnlyViewer && (
                  <button
                    type="button"
                    disabled={state.readOnlyMode || saving}
                    title={state.readOnlyMode ? 'Désactivé en mode lecture seule' : undefined}
                    onClick={() => void sendControl({ power: !state.power })}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      state.readOnlyMode
                        ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        : state.power
                        ? 'bg-slate-900 text-white hover:bg-slate-800'
                        : 'bg-sky-600 text-white hover:bg-sky-700'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{state.power ? 'Arrêter la PAC' : 'Démarrer la PAC'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto space-y-6">
          {(quickConnecting || melcloudConnecting) && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 flex items-center gap-3 text-xs text-sky-950">
              <div className="relative flex h-5 w-5 items-center justify-center shrink-0">
                <span className="absolute inline-flex h-full w-full rounded-full bg-sky-400/40 animate-ping" />
                <Loader2 className="relative h-4 w-4 animate-spin text-sky-600" />
              </div>
              <span className="font-medium">
                Connexion à MELCloud Home en cours… Veuillez patienter quelques secondes pendant la récupération des données de votre PAC.
              </span>
            </div>
          )}

          {isReadOnlyViewer && (
            <div className="bg-sky-50 border border-sky-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-sky-950">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-sky-700 shrink-0" />
                <span>
                  <strong>Consultation partagée (lecture seule) :</strong> aucune modification ni écriture PAC possible depuis cette vue.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (sharePreviewMode === 'full') {
                      setSharePreviewMode('light');
                    } else {
                      setUrlShareMode('light');
                    }
                  }}
                  className="px-3 py-1.5 font-semibold bg-sky-700 text-white hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Passer en Version Light (mobile)
                </button>
                {sharePreviewMode === 'full' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSharePreviewMode(null);
                      setActiveTab('share');
                    }}
                    className="px-3 py-1.5 font-semibold border border-sky-300 bg-white text-sky-900 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Quitter l’aperçu
                  </button>
                )}
              </div>
            </div>
          )}

          {suiviToast && (
            <div
              className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                suiviToast.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <div className="flex items-center gap-2">
                {suiviToast.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{suiviToast.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setSuiviToast(null)}
                className="font-semibold underline shrink-0"
              >
                Fermer
              </button>
            </div>
          )}

          {autoPrefillNotice && activeTab === 'dashboard' && (
            <div className="bg-sky-50/90 border border-sky-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-sky-950">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-sky-700 shrink-0" />
                <span>{autoPrefillNotice}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSuiviSelectedDate(yesterdayIso());
                    setActiveTab('suivi_entry');
                  }}
                  className="px-3 py-1.5 font-semibold bg-sky-700 text-white hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Compléter Saisie J-1
                </button>
                <button
                  type="button"
                  onClick={() => setAutoPrefillNotice(null)}
                  className="font-semibold text-sky-700 underline"
                >
                  Fermer
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between gap-4 text-xs text-red-700">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => void fetchState(true)}
                className="font-semibold underline whitespace-nowrap shrink-0"
              >
                Réessayer
              </button>
            </div>
          )}

          {state &&
            state.connection.source === 'simulation' &&
            !isReadOnlyViewer &&
            activeTab !== 'connection' &&
            activeTab !== 'theme' &&
            activeTab !== 'share' && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                <span>
                  <strong>Mode Simulation actif :</strong> les températures et consommations affichées sont des valeurs de démonstration (T° ext simulée {state.telemetry.outdoorTemp.toFixed(1)} °C).
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('connection')}
                  className="px-3 py-1.5 font-semibold bg-amber-900 text-white hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Identifiants MELCloud
                </button>
              </div>
            )}

          {state && activeTab === 'dashboard' && (
            <DashboardView
              state={state}
              suiviModel={model}
              entries={entries}
              reference={reference}
              consumptionGoals={consumptionGoals}
              hasN1Ref={hasN1References(reference)}
              entriesCount={Object.keys(entries).length}
              latestEntryDate={getLatestEnteredDate(entries)}
              cloudConfigured={cloudConfigured}
              cloudConnected={Boolean(cloudUser?.emailVerified)}
              cloudUserEmail={cloudUser?.email ?? null}
              cloudSyncing={cloudSyncing}
              cloudError={cloudError}
              onConnectCloud={isReadOnlyViewer ? undefined : handleConnectCloud}
              onSelectSuiviDate={handleSelectSuiviDate}
              onFetchZoneHistory={fetchZoneMultiDayHistory}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {state && activeTab === 'realtime' && (
            <>
              {/* Primary 4-Column KPI Strip */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-slate-500 leading-tight">
                    {state.connection.powerEstimatedFromEnergy
                      ? 'Puissance élec. (est.)'
                      : 'Puissance électrique'}
                  </div>
                  <div className="text-xl sm:text-3xl font-mono font-semibold tabular-nums text-slate-900 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {state.telemetry.electricalPowerW} W
                  </div>
                  <div className="text-[10.5px] sm:text-xs text-slate-500 font-mono tabular-nums mt-1 sm:mt-2 leading-snug">
                    {(
                      (state.telemetry.electricalPowerW / 1000) *
                      state.tariff.currentPriceEurPerKwh
                    ).toFixed(2)}{' '}
                    €/h ·{' '}
                    {state.tariff.plan === 'base'
                      ? `Base (${state.tariff.basePriceEur.toFixed(4)} €)`
                      : state.tariff.currentIsOffPeak
                      ? 'HC'
                      : 'HP'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-slate-500 leading-tight">
                    {state.connection.powerEstimatedFromEnergy
                      ? 'Puissance therm. (est.)'
                      : 'Puissance thermique'}
                  </div>
                  <div className="text-xl sm:text-3xl font-mono font-semibold tabular-nums text-amber-700 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {(state.telemetry.thermalPowerW / 1000).toFixed(2)} kW
                  </div>
                  <div className="text-[10.5px] sm:text-xs text-slate-500 font-mono tabular-nums mt-1 sm:mt-2 leading-snug">
                    Dép. {state.zone1.flowTemp.toFixed(1)}° · Ret. {state.zone1.returnTemp.toFixed(1)}°
                    {state.connection.flowTempEstimated ? ' (est.)' : ''}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-slate-500 leading-tight">
                    COP instantané
                  </div>
                  <div className="text-xl sm:text-3xl font-mono font-semibold tabular-nums text-emerald-700 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {state.telemetry.instantCop > 0 ? state.telemetry.instantCop.toFixed(2) : '—'}
                  </div>
                  <div className="text-[10.5px] sm:text-xs text-slate-500 font-mono tabular-nums mt-1 sm:mt-2 leading-snug">
                    SCOP 15j {state.telemetry.seasonalCop.toFixed(2)} · ΔT {state.telemetry.deltaTK.toFixed(1)} K
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs font-medium text-slate-500 leading-tight">
                    Aujourd’hui (00h→)
                  </div>
                  <div className="text-xl sm:text-3xl font-mono font-semibold tabular-nums text-slate-900 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {state.telemetry.dailyElecKwh.toFixed(1)} kWh
                  </div>
                  <div className="text-[10.5px] sm:text-xs text-slate-500 font-mono tabular-nums mt-1 sm:mt-2 leading-snug">
                    {state.telemetry.dailyCostEur.toFixed(2)} €
                    {state.yesterdayHourlyHistory && state.yesterdayHourlyHistory.length > 0
                      ? ` · Hier ${state.yesterdayHourlyHistory
                          .reduce((a, p) => a + p.elecPeakKwh + p.elecOffPeakKwh, 0)
                          .toFixed(1)} kWh`
                      : ` · ~${state.telemetry.monthlyProjectedEur.toFixed(0)} €/m`}
                  </div>
                </div>
              </div>

              {/* Thermodynamic Circuit */}
              <ThermodynamicFlowCard state={state} />

              {/* Real-Time Chart + Direct Controls */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                  <div className="mb-4">
                    <h2 className="text-base font-semibold text-slate-900">
                      Suivi en temps réel · Puissance électrique &amp; thermique
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Échantillonnage continu toutes les {state.connection.pollingIntervalSec} secondes ·{' '}
                      {state.tariff.plan === 'base'
                        ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €/kWh)`
                        : 'Les zones bleutées indiquent les Heures Creuses'}
                    </p>
                  </div>
                  <RealtimePowerChart samples={state.realtimeSeries} />
                </div>

                {/* Direct Control Panel (Read-Only Locked in Analysis Mode) */}
                <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                  <div className="border-b border-slate-100 pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold text-slate-900">Consignes &amp; ECS</h2>
                      {state.readOnlyMode && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                          <Lock className="w-3 h-3" />
                          Lecture seule
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {state.readOnlyMode
                        ? 'Commandes vers la PAC verrouillées pour analyse seule'
                        : 'Actions transmises directement à la régulation FTC6'}
                    </p>
                  </div>

                  {/* Zone 1 Control */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-900 truncate">{state.zone1.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                            state.zone1.activeHeating
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {state.zone1.activeHeating ? 'Chauffe' : 'Veille'}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">
                        Mesurée {state.zone1.roomTemp.toFixed(1)} °C
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={state.readOnlyMode || saving}
                          aria-label="Baisser consigne Zone 1"
                          onClick={() =>
                            void sendControl({
                              zone1: { targetRoomTemp: state.zone1.targetRoomTemp - 0.5 },
                            })
                          }
                          className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                            state.readOnlyMode
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-20 text-center font-mono tabular-nums text-lg font-semibold text-slate-500">
                          {state.zone1.targetRoomTemp.toFixed(1)} °C
                        </span>
                        <button
                          type="button"
                          disabled={state.readOnlyMode || saving}
                          aria-label="Augmenter consigne Zone 1"
                          onClick={() =>
                            void sendControl({
                              zone1: { targetRoomTemp: state.zone1.targetRoomTemp + 0.5 },
                            })
                          }
                          className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                            state.readOnlyMode
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={state.readOnlyMode || saving}
                        onClick={() =>
                          void sendControl({
                            zone1: {
                              controlMode:
                                state.zone1.controlMode === 'compensation_curve'
                                  ? 'room_thermostat'
                                  : 'compensation_curve',
                            },
                          })
                        }
                        className={`px-2.5 py-1.5 text-xs font-medium border rounded-md whitespace-nowrap transition-colors ${
                          state.readOnlyMode
                            ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {state.zone1.controlMode === 'compensation_curve' ? 'Loi d’eau' : 'Ambiance'}
                      </button>
                    </div>
                  </div>

                  {/* Zone 2 Control */}
                  <div className="pt-4 border-t border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-900 truncate">{state.zone2.name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                            state.zone2.activeHeating
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {state.zone2.activeHeating ? 'Chauffe' : 'Veille'}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={state.readOnlyMode || saving}
                        onClick={() =>
                          void sendControl({ zone2: { enabled: !state.zone2.enabled } })
                        }
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          state.readOnlyMode
                            ? 'text-slate-400 cursor-not-allowed'
                            : 'text-sky-700 hover:underline'
                        }`}
                      >
                        {state.zone2.enabled ? 'Désactiver' : 'Activer'}
                      </button>
                    </div>
                    {state.zone2.enabled && (
                      <div className="flex items-center justify-between gap-3">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={state.readOnlyMode || saving}
                            aria-label="Baisser consigne Zone 2"
                            onClick={() =>
                              void sendControl({
                                zone2: { targetRoomTemp: state.zone2.targetRoomTemp - 0.5 },
                              })
                            }
                            className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                              state.readOnlyMode
                                ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-20 text-center font-mono tabular-nums text-lg font-semibold text-slate-500">
                            {state.zone2.targetRoomTemp.toFixed(1)} °C
                          </span>
                          <button
                            type="button"
                            disabled={state.readOnlyMode || saving}
                            aria-label="Augmenter consigne Zone 2"
                            onClick={() =>
                              void sendControl({
                                zone2: { targetRoomTemp: state.zone2.targetRoomTemp + 0.5 },
                              })
                            }
                            className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                              state.readOnlyMode
                                ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        <span className="font-mono tabular-nums text-xs text-slate-500">
                          {state.zone2.roomTemp.toFixed(1)} °C
                        </span>
                      </div>
                    )}
                  </div>

                  {/* DHW / ECS Tank Control */}
                  <div className="pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">Eau Chaude Sanitaire (ECS)</span>
                      <span className="font-mono tabular-nums text-amber-700 font-medium">
                        Ballon {state.dhw.tankTemp.toFixed(1)} °C
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={state.readOnlyMode || saving}
                          aria-label="Baisser consigne ballon ECS"
                          onClick={() =>
                            void sendControl({
                              dhw: { targetTankTemp: state.dhw.targetTankTemp - 1 },
                            })
                          }
                          className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                            state.readOnlyMode
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-20 text-center font-mono tabular-nums text-lg font-semibold text-slate-500">
                          {state.dhw.targetTankTemp.toFixed(0)} °C
                        </span>
                        <button
                          type="button"
                          disabled={state.readOnlyMode || saving}
                          aria-label="Augmenter consigne ballon ECS"
                          onClick={() =>
                            void sendControl({
                              dhw: { targetTankTemp: state.dhw.targetTankTemp + 1 },
                            })
                          }
                          className={`w-10 h-10 inline-flex items-center justify-center rounded-lg border transition-colors ${
                            state.readOnlyMode
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={state.readOnlyMode || saving}
                        onClick={() =>
                          void sendControl({
                            dhw: { forcedBoost: !state.dhw.forcedBoost },
                          })
                        }
                        className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          state.readOnlyMode
                            ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                            : state.dhw.forcedBoost
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {state.dhw.forcedBoost ? 'Boost actif' : 'Boost ECS'}
                      </button>
                    </div>
                  </div>

                  {/* Quick System Modes */}
                  <div className="pt-4 border-t border-slate-100 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={state.readOnlyMode || saving}
                      onClick={() =>
                        void sendControl({ silentMode: !state.telemetry.silentMode })
                      }
                      className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        state.readOnlyMode
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : state.telemetry.silentMode
                          ? 'border-sky-600 bg-sky-50 text-sky-900'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Mode Silencieux
                    </button>
                    <button
                      type="button"
                      disabled={state.readOnlyMode || saving}
                      onClick={() => void sendControl({ holidayMode: !state.holidayMode })}
                      className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        state.readOnlyMode
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : state.holidayMode
                          ? 'border-amber-600 bg-amber-50 text-amber-900'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Mode Vacances
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {state && activeTab === 'zone_stats' && (
            <ZoneStatsView
              state={state}
              onFetchDay={fetchZoneDayArchive}
              onFetchHistory={fetchZoneMultiDayHistory}
              onOpenOptimizer={() => setActiveTab('optimizer')}
            />
          )}

          {state && activeTab === 'optimizer' && (
            <SetpointSimulatorView
              state={state}
              onFetchHistory={fetchZoneMultiDayHistory}
            />
          )}

          {state && activeTab === 'curve' && (
            <HeatingCurveEditor
              state={state}
              onSaveCurve={handleSaveCurve}
              saving={saving}
              readOnly={state.readOnlyMode || isReadOnlyViewer}
            />
          )}

          {state && activeTab === 'history' && (
            <EnergyHistoryView state={state} onFetchDay={fetchZoneDayArchive} />
          )}

          {state && activeTab === 'automation' && (
            <AutomationTariffView
              state={state}
              onSaveTariff={handleSaveTariff}
              onToggleRule={handleToggleRule}
              saving={saving}
              readOnly={state.readOnlyMode || isReadOnlyViewer}
              derivedTtc={derivedTtc}
              onApplyDerivedTtc={handleApplyCalibratedTtc}
            />
          )}

          {state && activeTab === 'connection' && !isReadOnlyViewer && (
            <MelcloudConnectView
              state={state}
              staticMode={staticMode}
              onConnect={async (payload) => {
                await handleConnectMelcloud(payload);
              }}
              onDisconnect={handleDisconnectMelcloud}
              hasQuickVault={hasQuickMelcloud}
              onClearQuickVault={handleClearQuickMelcloud}
              connecting={saving}
              errorMessage={connectError}
            />
          )}

          {activeTab === 'suivi_entry' && (
            <SuiviEntryView
              selectedDate={suiviSelectedDate}
              onChangeDate={handleSelectSuiviDate}
              entries={entries}
              reference={reference}
              model={model}
              onSaveDay={handleSaveDay}
              onSaveBoth={handleSaveBoth}
              onDeleteDay={handleDeleteDay}
              onExportExcel={() => exportExcelWorkbook(model, entries)}
              onDownloadMobile={handleDownloadMobile}
              onGoToImport={() => setActiveTab('suivi_settings')}
              onPrefillFromMelcloud={handlePrefillFromMelcloud}
              onBackfillMissingFromMelcloud={handleBackfillMissingFromMelcloud}
              onOpenMelcloudConnect={() => setActiveTab('connection')}
              melcloudConnected={
                Boolean(state?.connection.connected && state.connection.source !== 'simulation')
              }
              enedisConfigured={isEnedisConfigured(enedisConfig)}
              onPrefillFromEnedis={isReadOnlyViewer ? undefined : handlePrefillFromEnedis}
              autoPrefillNotice={autoPrefillNotice}
              onDismissAutoPrefillNotice={() => setAutoPrefillNotice(null)}
              readOnly={isReadOnlyViewer}
              linkedExcelName={linkedExcelName}
              autoWriteExcel={autoWriteExcel}
              writingExcel={writingExcel}
              onToggleAutoWriteExcel={handleToggleAutoWriteExcel}
              onWriteToLinkedExcel={handleWriteToLinkedExcel}
              onPatchExcelFile={handlePatchExcelFile}
              cloudActive={Boolean(cloudUser?.emailVerified)}
              cloudConfigured={cloudConfigured}
              cloudUserEmail={cloudUser?.email ?? null}
              cloudSyncing={cloudSyncing}
              cloudError={cloudError}
              onConnectCloud={isReadOnlyViewer ? undefined : handleConnectCloud}
            />
          )}

          {activeTab === 'suivi_dashboard' && (
            <SuiviDashboardView
              model={model}
              reference={reference}
              consumptionGoals={consumptionGoals}
              onUpdateConsumptionGoals={handleUpdateConsumptionGoals}
              onGoToImport={() => setActiveTab('suivi_settings')}
              readOnly={isReadOnlyViewer}
              cloudConfigured={cloudConfigured}
              cloudActive={Boolean(cloudUser?.emailVerified)}
              cloudUserEmail={cloudUser?.email ?? null}
              cloudSyncing={cloudSyncing}
              cloudError={cloudError}
              onConnectCloud={isReadOnlyViewer ? undefined : handleConnectCloud}
            />
          )}

          {activeTab === 'suivi_journal' && (
            <SuiviJournalView
              model={model}
              onEditDay={(iso) => {
                handleSelectSuiviDate(iso);
                setActiveTab('suivi_entry');
              }}
              onDeleteDay={handleDeleteDay}
              readOnly={isReadOnlyViewer}
            />
          )}

          {activeTab === 'suivi_settings' && !isReadOnlyViewer && (
            <SuiviSettingsView
              entries={entries}
              reference={reference}
              model={model}
              onImportExcel={handleImportExcel}
              onImportJson={handleImportJson}
              onUpdateParams={handleUpdateParams}
              onUpdateYearN1={handleUpdateYearN1}
              onResetDefaultData={handleResetDefaultData}
              linkedExcelName={linkedExcelName}
              writingExcel={writingExcel}
              onWriteToLinkedExcel={handleWriteToLinkedExcel}
              onPatchExcelFile={handlePatchExcelFile}
              onApplyEcodanBasePrice={handleApplyCalibratedTtc}
              ecodanBasePriceEur={state?.tariff.basePriceEur}
              cloudUserEmail={cloudUser?.email ?? null}
              cloudConfigured={cloudConfigured}
              cloudSyncing={cloudSyncing}
              cloudError={cloudError}
              onConnectCloud={handleConnectCloud}
              onDisconnectCloud={handleDisconnectCloud}
              onPushLocalToCloud={handlePushLocalToCloud}
              enedisConfig={enedisConfig}
              cloudEnedisBackedUp={cloudEnedisBackedUp}
              onSaveEnedisConfig={handleSaveEnedisConfig}
              onDeleteEnedisCloud={handleDeleteEnedisCloud}
              onApplyEnedisPoints={handleApplyEnedisPoints}
            />
          )}

          {state && isMirrorTab(activeTab) && (
            <MelcloudMirrorView
              state={state}
              activeSection={activeTab}
              onSelectSection={setActiveTab}
            />
          )}

          {activeTab === 'share' && !isReadOnlyViewer && (
            <ShareView
              melcloudConnected={
                Boolean(state?.connection.connected && state.connection.source !== 'simulation')
              }
              staticMode={staticMode}
              shareKey={ownerShareKey}
              onEnableLiveShare={handleEnableLiveShare}
              onRevokeLiveShare={handleRevokeLiveShare}
              onPreviewMode={(mode) => setSharePreviewMode(mode)}
            />
          )}

          {activeTab === 'theme' && (
            <ThemeSelectorView theme={theme} onSelectTheme={setTheme} />
          )}
        </main>
      </div>

      <UpdateModal
        open={updateModalOpen}
        onClose={() => setUpdateModalOpen(false)}
        appVersion={appVersion}
        versionDate={versionDate}
        staticMode={staticMode}
        onSyncData={async () => {
          await fetchState(true);
        }}
      />

      {mobilePreviewOpen && !isInsideMobilePreview && (() => {
        const previewUrl =
          mobilePreviewKind === 'light'
            ? `${window.location.pathname}?share=light&mobilePreview=1`
            : `${window.location.pathname}?mobilePreview=1&tab=${encodeURIComponent(activeTab)}`;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-5 gap-3"
            role="dialog"
            aria-modal="true"
            aria-label="Prévisualisation smartphone"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobilePreviewOpen(false);
            }}
          >
            {/* Preview toolbar */}
            <div className="w-full max-w-[780px] flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-slate-900/95 px-3 py-2 text-xs text-slate-200 shadow-xl">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Prévisualisation smartphone</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-800 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setMobilePreviewKind('app')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                      mobilePreviewKind === 'app'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    App complète
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobilePreviewKind('light')}
                    className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                      mobilePreviewKind === 'light'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Light mobile
                  </button>
                </div>

                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-800 p-0.5 text-[11px] font-mono">
                  {([360, 390, 430] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setMobilePreviewWidth(w)}
                      className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                        mobilePreviewWidth === w
                          ? 'bg-slate-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setMobilePreviewReloadKey((k) => k + 1)}
                  title="Recharger l’aperçu"
                  className="p-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePreviewOpen(false)}
                  aria-label="Fermer la prévisualisation smartphone"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 hover:text-white transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Fermer</span>
                </button>
              </div>
            </div>

            {/* Realistic phone frame hosting live responsive iframe */}
            <div
              className="relative flex flex-col items-center rounded-[2.4rem] border-[6px] border-slate-800 bg-slate-900 shadow-2xl overflow-hidden transition-[width] duration-200"
              style={{
                width: `min(calc(100vw - 24px), ${mobilePreviewWidth + 12}px)`,
                height: 'min(calc(100vh - 108px), 844px)',
              }}
            >
              <div className="w-full h-6 bg-slate-900 flex items-center justify-center shrink-0">
                <div className="w-20 h-3 rounded-full bg-slate-800" />
              </div>
              <iframe
                ref={mobilePreviewIframeRef}
                key={`${mobilePreviewKind}-${mobilePreviewReloadKey}`}
                src={previewUrl}
                onLoad={sendMobilePreviewSnapshot}
                title="Aperçu smartphone PAC Cockpit"
                className={`w-full flex-1 border-0 ${
                  theme === 'sombre' ? 'bg-[#0B1220]' : 'bg-[#F4F6F9]'
                }`}
              />
              <div className="w-full h-4 bg-slate-900 flex items-center justify-center shrink-0">
                <div className="w-24 h-1 rounded-full bg-slate-700" />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
