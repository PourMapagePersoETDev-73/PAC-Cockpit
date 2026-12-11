import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownCircle,
  BarChart3,
  Compass,
  Home,
  LayoutGrid,
  LineChart,
  Link2,
  Lock,
  Menu,
  Minus,
  Palette,
  PieChart,
  Plus,
  Power,
  RefreshCw,
  SlidersHorizontal,
  Thermometer,
  TrendingUp,
  Wifi,
  X,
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
import { RealtimePowerChart } from './components/RealtimePowerChart.tsx';
import { ThermodynamicFlowCard } from './components/ThermodynamicFlowCard.tsx';
import { HeatingCurveEditor } from './components/HeatingCurveEditor.tsx';
import { EnergyHistoryView } from './components/EnergyHistoryView.tsx';
import { AutomationTariffView } from './components/AutomationTariffView.tsx';
import { MelcloudConnectView } from './components/MelcloudConnectView.tsx';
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

type NavTab =
  | 'dashboard'
  | 'realtime'
  | 'zone_stats'
  | 'optimizer'
  | 'curve'
  | 'history'
  | 'automation'
  | 'connection'
  | MirrorSectionTab
  | 'theme';

interface NavGroup {
  heading: string;
  items: Array<{ id: NavTab; label: string; icon: typeof Activity }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Cockpit Ecodan',
    items: [
      { id: 'dashboard', label: 'Tableau de bord', icon: Home },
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
    heading: 'Apparence',
    items: [{ id: 'theme', label: 'Thème', icon: Palette }],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

const SESSION_STORAGE_KEY = 'ecodan_session_token';
const THEME_STORAGE_KEY = 'ecodan_theme';
const VALID_THEMES: ThemeId[] = ['clair', 'sombre', 'bleu', 'vert'];

const VERSION_DATE = '11 déc. 2026';

function isMirrorTab(tab: NavTab): tab is MirrorSectionTab {
  return tab.startsWith('mirror_');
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
      {/* House with chimney silhouette */}
      <path
        d="M11 14V9.5h3v2.4L20 7.5l12 8.2h-2.5v15.8H10.5V15.7H8l3-1.7Z"
        fill="#BAE6FD"
        fillOpacity="0.22"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      {/* Heat pump unit box */}
      <rect
        x="12.5"
        y="18.2"
        width="15"
        height="10.2"
        rx="1.2"
        fill="#0F172A"
        fillOpacity="0.32"
        stroke="#FFFFFF"
        strokeWidth="1.5"
      />
      {/* Unit feet */}
      <line x1="15" y1="28.6" x2="15" y2="30.8" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="25" y1="28.6" x2="25" y2="30.8" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
      {/* Fan circle + blades */}
      <circle cx="17.3" cy="23.3" r="3.4" fill="#38BDF8" fillOpacity="0.35" stroke="#FFFFFF" strokeWidth="1.3" />
      <path
        d="M17.3 23.3c0-1.4.9-2.1 1.4-1.6s-.3 1.4-1.4 1.6Zm0 0c1.4 0 2.1.9 1.6 1.4s-1.4-.3-1.6-1.4Zm0 0c0 1.4-.9 2.1-1.4 1.6s.3-1.4 1.4-1.6Zm0 0c-1.4 0-2.1-.9-1.6-1.4s1.4.3 1.6 1.4Z"
        fill="#FFFFFF"
      />
      {/* Louver vents */}
      <line x1="22.4" y1="20.7" x2="25.6" y2="20.7" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="22.4" y1="23.3" x2="25.6" y2="23.3" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="22.4" y1="25.9" x2="25.6" y2="25.9" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ConnectionChainBadge({ connected }: { connected: boolean }) {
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
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('V1.2');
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
      return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<EcodanState | null>(null);
  const [staticMode, setStaticMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (sessionToken) h.Authorization = `Bearer ${sessionToken}`;
    return h;
  }, [sessionToken]);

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
      initial.connection.accountLabel = 'Aperçu statique GitHub Pages (Simulation locale)';
      initial.zoneStats = buildSimulationZoneStats(initial, 'today');
      initial.yesterdayZoneStats = buildSimulationZoneStats(initial, 'yesterday');
      return initial;
    });
    setErrorMsg(null);
  }, []);

  const fetchState = useCallback(
    async (manual = false) => {
      if (staticMode) {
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
        if (!res.ok) throw new Error(`Erreur serveur (${res.status})`);
        const data = (await res.json()) as EcodanState;
        if (sessionToken && data.connection.source === 'simulation') {
          try {
            window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
          } catch {
            // ignore
          }
          setSessionToken(null);
        }
        setState(data);
        setErrorMsg(null);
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
    [authHeaders, enterStaticMode, sessionToken, staticMode]
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    void fetchState(false);
    if (!window.location.hostname.endsWith('.github.io')) {
      fetch('/api/system/version')
        .then((r) => {
          const ct = (r.headers.get('content-type') ?? '').toLowerCase();
          return r.ok && ct.includes('json') ? r.json() : null;
        })
        .then((info: SystemVersionInfo | null) => {
          if (info?.displayVersion) setAppVersion(info.displayVersion);
        })
        .catch(() => {
          // fallback V1.2
        });
    }
  }, [fetchState]);

  useEffect(() => {
    const intervalMs = (state?.connection.pollingIntervalSec ?? 5) * 1000;
    const timer = setInterval(() => {
      void fetchState(false);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [fetchState, state?.connection.pollingIntervalSec]);

  const sendControl = async (cmd: ControlCommandPayload) => {
    if (staticMode) {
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
    if (staticMode) {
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
    if (staticMode) {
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
  }) => {
    if (staticMode) {
      setConnectError(
        'Connexion directe impossible depuis GitHub Pages (hébergement statique sans serveur relais). Démarrez le serveur local (npm run dev) pour connecter MELCloud Home.'
      );
      return;
    }
    setSaving(true);
    setConnectError(null);
    try {
      const res = await fetch('/api/melcloud/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        sessionToken?: string;
        state?: EcodanState;
        error?: string;
      };
      if (!res.ok || !json.sessionToken || !json.state) {
        throw new Error(json.error ?? 'Connexion MELCloud impossible');
      }
      try {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, json.sessionToken);
      } catch {
        // ignore
      }
      setSessionToken(json.sessionToken);
      setState(json.state);
      setActiveTab('realtime');
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Erreur d’authentification');
    } finally {
      setSaving(false);
    }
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
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // ignore
      }
      setSessionToken(null);
      setState(json);
    } finally {
      setSaving(false);
    }
  };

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
                  Ecodan Cockpit
                </span>
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-700 shrink-0">
                  {appVersion}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                {VERSION_DATE}
              </div>
            </div>
          </a>
        </div>

        <nav
          aria-label="Navigation principale"
          className="flex-1 px-3 py-4 space-y-5 overflow-y-auto"
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.heading}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white theme-nav-active'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white border-r border-slate-200 flex flex-col z-10">
            <div className="px-4 py-3 flex items-center justify-between border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <BrandHeatLogo />
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                      Ecodan Cockpit
                    </span>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-700">
                      {appVersion}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                    {VERSION_DATE}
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
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
              {NAV_GROUPS.map((group) => (
                <div key={group.heading} className="space-y-1">
                  <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.heading}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-slate-900 text-white theme-nav-active'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="h-16 bg-white border-b border-slate-200 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              type="button"
              aria-label="Ouvrir le menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
                <span className="hidden md:inline">Ecodan Zubadan</span>
                <span className="hidden md:inline" aria-hidden="true">/</span>
                <span className="font-semibold text-slate-900 truncate">{activeNavTitle}</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center gap-1.5 truncate">
                <span className="sm:hidden">{parisCompactDate}</span>
                <span className="hidden sm:inline capitalize">{parisFullDate}</span>
                {state && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-sky-700">
                      T° ext {state.telemetry.outdoorTemp.toFixed(1)} °C
                    </span>
                    <span className="hidden md:inline" aria-hidden="true">·</span>
                    <span className="hidden md:inline">
                      {state.tariff.plan === 'base'
                        ? 'Tarif Base'
                        : state.tariff.currentIsOffPeak
                        ? 'HC'
                        : 'HP'}
                    </span>
                  </>
                )}
              </div>
            </div>

            {state && (
              <div className="flex items-center gap-2 sm:gap-2.5 pl-1 sm:pl-2 shrink-0">
                <ConnectionChainBadge
                  connected={state.connection.connected && state.connection.source !== 'simulation'}
                />
                <button
                  type="button"
                  onClick={() => setActiveTab('connection')}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'connection'
                      ? 'bg-sky-700 text-white'
                      : 'bg-sky-600 text-white hover:bg-sky-700'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Connexion MELCloud</span>
                  <span className="md:hidden sr-only">Connexion MELCloud</span>
                </button>
              </div>
            )}
          </div>

          {state && (
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                title={`Vérifier les mises à jour (${appVersion})`}
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowDownCircle className="w-3.5 h-3.5 text-sky-600" />
                <span className="hidden sm:inline">MàJ</span>
                <span className="font-mono text-[11px] text-slate-600">{appVersion}</span>
              </button>
              <button
                type="button"
                aria-label="Actualiser les données"
                onClick={() => void fetchState(true)}
                disabled={syncing}
                className="inline-flex items-center justify-center gap-2 w-10 h-10 sm:w-auto sm:h-10 sm:px-3.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  strokeWidth={2.25}
                  className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">Actualiser</span>
              </button>
              <button
                type="button"
                disabled={state.readOnlyMode || saving}
                title={state.readOnlyMode ? 'Désactivé en mode lecture seule' : undefined}
                onClick={() => void sendControl({ power: !state.power })}
                className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  state.readOnlyMode
                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                    : state.power
                    ? 'bg-slate-900 text-white hover:bg-slate-800'
                    : 'bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                <Power className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span className="hidden sm:inline">
                  {state.power ? 'Arrêter la PAC' : 'Démarrer la PAC'}
                </span>
                <span className="sm:hidden">PAC</span>
              </button>
            </div>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto space-y-6">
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

          {state && state.connection.source === 'simulation' && activeTab !== 'connection' && activeTab !== 'theme' && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
              <span>
                <strong>Mode Simulation actif :</strong> les températures et consommations affichées sont des valeurs de démonstration (T° ext simulée {state.telemetry.outdoorTemp.toFixed(1)} °C).
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('connection')}
                className="px-3 py-1.5 font-semibold bg-amber-900 text-white hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Connecter mon MELCloud Home
              </button>
            </div>
          )}

          {state && activeTab === 'dashboard' && (
            <DashboardView
              state={state}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {state && activeTab === 'realtime' && (
            <>
              {/* Primary 4-Column KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">
                    {state.connection.powerEstimatedFromEnergy
                      ? 'Puissance électrique (est. / h)'
                      : 'Puissance électrique'}
                  </div>
                  <div className="text-3xl font-mono font-semibold tabular-nums text-slate-900 mt-1.5">
                    {state.telemetry.electricalPowerW} W
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums mt-2">
                    {(
                      (state.telemetry.electricalPowerW / 1000) *
                      state.tariff.currentPriceEurPerKwh
                    ).toFixed(2)}{' '}
                    €/h ·{' '}
                    {state.tariff.plan === 'base'
                      ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €)`
                      : state.tariff.currentIsOffPeak
                      ? 'Heures Creuses'
                      : 'Heures Pleines'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">
                    {state.connection.powerEstimatedFromEnergy
                      ? 'Puissance thermique (est. / h)'
                      : 'Puissance thermique'}
                  </div>
                  <div className="text-3xl font-mono font-semibold tabular-nums text-amber-700 mt-1.5">
                    {(state.telemetry.thermalPowerW / 1000).toFixed(2)} kW
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums mt-2">
                    Départ {state.zone1.flowTemp.toFixed(1)} °C · Retour {state.zone1.returnTemp.toFixed(1)} °C
                    {state.connection.flowTempEstimated ? ' (est.)' : ''}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">COP instantané</div>
                  <div className="text-3xl font-mono font-semibold tabular-nums text-emerald-700 mt-1.5">
                    {state.telemetry.instantCop > 0 ? state.telemetry.instantCop.toFixed(2) : '—'}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums mt-2">
                    SCOP 14j {state.telemetry.seasonalCop.toFixed(2)} · ΔT {state.telemetry.deltaTK.toFixed(1)} K
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">Aujourd’hui (depuis 00h00)</div>
                  <div className="text-3xl font-mono font-semibold tabular-nums text-slate-900 mt-1.5">
                    {state.telemetry.dailyElecKwh.toFixed(1)} kWh
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums mt-2">
                    {state.telemetry.dailyCostEur.toFixed(2)} € aujourd’hui
                    {state.yesterdayHourlyHistory && state.yesterdayHourlyHistory.length > 0
                      ? ` · Hier ${state.yesterdayHourlyHistory
                          .reduce((a, p) => a + p.elecPeakKwh + p.elecOffPeakKwh, 0)
                          .toFixed(1)} kWh`
                      : ` · ~${state.telemetry.monthlyProjectedEur.toFixed(0)} €/mois`}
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
              readOnly={state.readOnlyMode}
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
              readOnly={state.readOnlyMode}
            />
          )}

          {state && activeTab === 'connection' && (
            <MelcloudConnectView
              state={state}
              staticMode={staticMode}
              onConnect={handleConnectMelcloud}
              onDisconnect={handleDisconnectMelcloud}
              connecting={saving}
              errorMessage={connectError}
            />
          )}

          {state && isMirrorTab(activeTab) && (
            <MelcloudMirrorView
              state={state}
              activeSection={activeTab}
              onSelectSection={setActiveTab}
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
        staticMode={staticMode}
        onSyncData={async () => {
          await fetchState(true);
        }}
      />
    </div>
  );
}
