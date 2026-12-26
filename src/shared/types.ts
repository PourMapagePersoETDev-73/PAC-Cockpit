export type ConnectionSource = 'simulation' | 'melcloud_home' | 'melcloud_classic';

export type OperationMode =
  | 'heating_z1'
  | 'heating_z2'
  | 'heating_both'
  | 'dhw'
  | 'defrost'
  | 'idle'
  | 'off'
  | 'holiday';

export type ZoneControlMode = 'room_thermostat' | 'flow_temp' | 'compensation_curve';

export type DhwMode = 'normal' | 'eco';

export type TariffPlanType = 'base' | 'hphc' | 'tempo';

export type TempoDayColor = 'bleu' | 'blanc' | 'rouge';

export interface CurvePoint {
  outdoorTemp: number;
  flowTemp: number;
}

export interface ZoneState {
  id: 1 | 2;
  name: string;
  enabled: boolean;
  emitterType: 'plancher_chauffant' | 'radiateurs';
  roomTemp: number;
  targetRoomTemp: number;
  flowTemp: number;
  targetFlowTemp: number;
  returnTemp: number;
  controlMode: ZoneControlMode;
  curve: CurvePoint[];
  activeHeating?: boolean;
  heatingReason?: string;
}

export interface DhwState {
  tankTemp: number;
  targetTankTemp: number;
  mode: DhwMode;
  forcedBoost: boolean;
  tankVolumeLiters: number;
  legionellaNextAt: string;
}

export interface ZubadanTelemetry {
  electricalPowerW: number;
  thermalPowerW: number;
  instantCop: number;
  seasonalCop: number;
  compressorFreqHz: number;
  compressorModulationPct: number;
  flashInjectionActive: boolean;
  defrostActive: boolean;
  primaryFlowLpm: number;
  outdoorTemp: number;
  deltaTK: number;
  silentMode: boolean;
  dailyElecKwh: number;
  dailyThermalKwh: number;
  dailyCostEur: number;
  monthlyProjectedEur: number;
  dailyFreeAirKwh: number;
  waterPressureBar?: number | null;
  circulatorActive?: boolean;
  backupHeaterActive?: boolean | null;
  backupHeaterSource?: 'melcloud' | 'estimated' | 'unavailable';
  backupHeaterDetail?: string;
}

export interface TariffConfig {
  plan: TariffPlanType;
  basePriceEur: number;
  hpPriceEur: number;
  hcPriceEur: number;
  hcStartHour: number;
  hcEndHour: number;
  tempoColorToday: TempoDayColor;
  tempoBleuHpEur: number;
  tempoBleuHcEur: number;
  tempoBlancHpEur: number;
  tempoBlancHcEur: number;
  tempoRougeHpEur: number;
  tempoRougeHcEur: number;
  currentIsOffPeak: boolean;
  currentPriceEurPerKwh: number;
}

export interface AutomationRule {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  triggerSummary: string;
  actionSummary: string;
  category: 'tariff' | 'dhw' | 'efficiency';
  lastTriggeredAt: string | null;
}

export interface RealtimeSample {
  timestamp: string;
  label: string;
  electricalKw: number;
  thermalKw: number;
  cop: number;
  outdoorTemp: number;
  flowTemp: number;
  returnTemp: number;
  isOffPeak: boolean;
  costPerHour: number;
}

export interface EnergyHistoryPoint {
  label: string;
  dateIso: string;
  elecPeakKwh: number;
  elecOffPeakKwh: number;
  thermalKwh: number;
  avgCop: number;
  avgOutdoorTemp: number | null;
  costEur: number;
}

export type ThemeId = 'clair' | 'sombre' | 'bleu' | 'vert';

export interface SystemVersionInfo {
  version: string;
  displayVersion: string;
  lastModifiedDate?: string;
  gitAvailable: boolean;
  hasGitRemote: boolean;
  repoSlug: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  canApplyGitPull: boolean;
  status: 'up_to_date' | 'update_available' | 'no_repo_configured' | 'error';
  message: string;
  releaseUrl?: string;
  repoSlug?: string | null;
  checkedAt: string;
}

export interface MelcloudErrorEntry {
  timestamp: string;
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface MirrorHistoryPoint {
  timestamp: string;
  label: string;
  roomTempZ1: number;
  targetTempZ1: number;
  roomTempZ2: number;
  targetTempZ2: number;
  tankTemp: number;
  targetTankTemp: number;
  flowTemp: number;
  returnTemp: number;
  outdoorTemp: number;
  mode: 'heating' | 'dhw' | 'defrost' | 'idle' | 'off';
  activeZone: 'z1' | 'z2' | 'both' | 'none';
}

export interface WifiDiagnostics {
  rssiDbm: number;
  qualityPct: number;
  qualityLabel: string;
  adapterModel: string;
  lastCommunicationAt: string;
  online: boolean;
}

export interface ConnectionStatus {
  source: ConnectionSource;
  connected: boolean;
  accountLabel: string;
  deviceId: string;
  unitModel: string;
  wifiAdapter: string;
  controllerVersion: string;
  lastSyncAt: string;
  pollingIntervalSec: number;
  lastError: string | null;
  flowTempEstimated?: boolean;
  powerEstimatedFromEnergy?: boolean;
  internalTempSource?: 'melcloud_report' | 'estimated';
  roomTempResolution?: 0.5 | 0.1;
}

export type ZoneStatRegime = 'heating_z1' | 'heating_z2' | 'heating_both' | 'dhw' | 'defrost' | 'idle';

export interface ZoneRegimeStat {
  regime: ZoneStatRegime;
  label: string;
  sublabel: string;
  minutes: number;
  pctActive: number;
  pctTotal: number;
  elecKwh: number;
  thermalKwh: number;
  costEur: number;
  avgElecW: number;
  avgThermalW: number;
  minElecW?: number;
  maxElecW?: number;
  avgCop: number;
  avgFlowTemp: number | null;
  maxFlowTemp?: number | null;
  avgDeltaTK: number | null;
  cycles: number;
  avgCycleMin?: number;
  longestCycleMin?: number;
  shortCyclesCount?: number;
  peakKwh?: number;
  offPeakKwh?: number;
  avgOutdoorTemp?: number | null;
}

export interface HourlyZoneBreakdown {
  hour: number;
  label: string;
  z1Kwh: number;
  z2Kwh: number;
  bothKwh: number;
  dhwKwh: number;
  totalKwh: number;
  avgElecW: number;
  dominantRegime: ZoneStatRegime;
  z1Min: number;
  z2Min: number;
  bothMin: number;
  dhwMin: number;
  idleMin: number;
}

export interface ZoneAttributionSummary {
  zoneId: 1 | 2;
  name: string;
  soloMinutes: number;
  sharedMinutes: number;
  totalActiveMinutes: number;
  soloElecKwh: number;
  sharedElecKwh: number;
  totalElecKwh: number;
  totalThermalKwh: number;
  totalCostEur: number;
  avgActiveWatts: number;
  sharePct: number;
}

export interface ZoneTimelineSegment {
  startIso: string;
  endIso: string;
  startLabel: string;
  endLabel: string;
  regime: ZoneStatRegime;
  minutes: number;
  avgElecW: number;
  elecKwh: number;
  flowZ1: number | null;
  flowZ2: number | null;
  primaryFlow: number | null;
  primaryReturn: number | null;
}

export interface ZoneTransitionEntry {
  timestamp: string;
  label: string;
  fromRegime: ZoneStatRegime;
  toRegime: ZoneStatRegime;
  reason: string;
}

export interface ZoneStatsSnapshot {
  dayYmd?: string;
  windowLabel: string;
  observedMinutes: number;
  activeMinutes: number;
  totalElecKwh: number;
  totalThermalKwh: number;
  totalCostEur: number;
  outdoorAvg?: number | null;
  outdoorMin?: number | null;
  outdoorMax?: number | null;
  source: 'melcloud_reports' | 'live_session' | 'simulation';
  regimes: ZoneRegimeStat[];
  zones: [ZoneAttributionSummary, ZoneAttributionSummary];
  hourlyBreakdown?: HourlyZoneBreakdown[];
  timeline: ZoneTimelineSegment[];
  recentTransitions: ZoneTransitionEntry[];
}

export interface SummerEcsDaySample {
  ymd: string;
  elecKwh: number;
  thermalKwh: number;
  outdoorAvg: number | null;
}

export interface DayZoneArchive {
  dayYmd: string;
  label: string;
  hourlyHistory: EnergyHistoryPoint[];
  zoneStats: ZoneStatsSnapshot | null;
}

export interface EcodanState {
  power: boolean;
  readOnlyMode: boolean;
  holidayMode: boolean;
  operationMode: OperationMode;
  connection: ConnectionStatus;
  telemetry: ZubadanTelemetry;
  zone1: ZoneState;
  zone2: ZoneState;
  dhw: DhwState;
  tariff: TariffConfig;
  rules: AutomationRule[];
  realtimeSeries: RealtimeSample[];
  hourlyHistory: EnergyHistoryPoint[];
  yesterdayHourlyHistory?: EnergyHistoryPoint[];
  dailyHistory: EnergyHistoryPoint[];
  monthlyHistory: EnergyHistoryPoint[];
  wifi?: WifiDiagnostics;
  errorLog?: MelcloudErrorEntry[];
  mirrorHistory?: MirrorHistoryPoint[];
  zoneStats?: ZoneStatsSnapshot;
  yesterdayZoneStats?: ZoneStatsSnapshot;
  summerEcsDays?: SummerEcsDaySample[];
}

export interface ControlCommandPayload {
  power?: boolean;
  holidayMode?: boolean;
  silentMode?: boolean;
  zone1?: {
    targetRoomTemp?: number;
    targetFlowTemp?: number;
    controlMode?: ZoneControlMode;
  };
  zone2?: {
    enabled?: boolean;
    targetRoomTemp?: number;
    targetFlowTemp?: number;
    controlMode?: ZoneControlMode;
  };
  dhw?: {
    targetTankTemp?: number;
    mode?: DhwMode;
    forcedBoost?: boolean;
  };
  outdoorTempOverride?: number;
}

export interface SetpointProfile {
  z1DayTemp: number;
  z1NightTemp: number;
  z2DayTemp: number;
  z2NightTemp: number;
  dayStartHour: number;
  z2DayStartHour?: number;
  nightStartHour: number;
}

export interface VirtualScenarioHourlyPoint {
  hour: number;
  label: string;
  baselineElecKwh: number;
  scenarioElecKwh: number;
  baselineCostEur: number;
  scenarioCostEur: number;
}

export interface VirtualScenarioResult {
  id: string;
  name: string;
  description: string;
  profile: SetpointProfile;
  dailyElecKwh: number;
  dailyThermalKwh: number;
  dailyCostEur: number;
  avgCop: number;
  deltaElecKwh: number;
  deltaCostEur: number;
  deltaPct: number;
  monthlyCostEur: number;
  heatingSeasonSavingsEur: number;
  z1SoloPct: number;
  z2SoloPct: number;
  bothPct: number;
  dhwPct: number;
  estimatedShortCyclesReductionPct: number;
  hourlyComparison: VirtualScenarioHourlyPoint[];
  advice: string;
  isCustomSaved?: boolean;
}

export interface SavedCustomScenario {
  id: string;
  name: string;
  profile: SetpointProfile;
  createdAt: string;
  updatedAt: string;
}


