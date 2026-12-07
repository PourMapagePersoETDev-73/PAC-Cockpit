import type {
  AutomationRule,
  ControlCommandPayload,
  CurvePoint,
  EcodanState,
  EnergyHistoryPoint,
  MelcloudErrorEntry,
  MirrorHistoryPoint,
  OperationMode,
  RealtimeSample,
  TariffConfig,
  WifiDiagnostics,
} from '../src/shared/types.ts';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function interpolateCurve(curve: CurvePoint[], outdoorTemp: number): number {
  const sorted = [...curve].sort((a, b) => a.outdoorTemp - b.outdoorTemp);
  if (sorted.length === 0) return 35;
  if (outdoorTemp <= sorted[0].outdoorTemp) return sorted[0].flowTemp;
  if (outdoorTemp >= sorted[sorted.length - 1].outdoorTemp) {
    return sorted[sorted.length - 1].flowTemp;
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const p1 = sorted[i];
    const p2 = sorted[i + 1];
    if (outdoorTemp >= p1.outdoorTemp && outdoorTemp <= p2.outdoorTemp) {
      const ratio = (outdoorTemp - p1.outdoorTemp) / (p2.outdoorTemp - p1.outdoorTemp);
      return round1(p1.flowTemp + ratio * (p2.flowTemp - p1.flowTemp));
    }
  }
  return 35;
}

export function computeCurrentPrice(tariff: TariffConfig, hour: number): { isOffPeak: boolean; price: number } {
  const isHc =
    tariff.hcStartHour > tariff.hcEndHour
      ? hour >= tariff.hcStartHour || hour < tariff.hcEndHour
      : hour >= tariff.hcStartHour && hour < tariff.hcEndHour;

  if (tariff.plan === 'base') {
    return { isOffPeak: false, price: tariff.basePriceEur };
  }
  if (tariff.plan === 'hphc') {
    return { isOffPeak: isHc, price: isHc ? tariff.hcPriceEur : tariff.hpPriceEur };
  }
  // EDF Tempo
  if (tariff.tempoColorToday === 'rouge') {
    return { isOffPeak: isHc, price: isHc ? tariff.tempoRougeHcEur : tariff.tempoRougeHpEur };
  }
  if (tariff.tempoColorToday === 'blanc') {
    return { isOffPeak: isHc, price: isHc ? tariff.tempoBlancHcEur : tariff.tempoBlancHpEur };
  }
  return { isOffPeak: isHc, price: isHc ? tariff.tempoBleuHcEur : tariff.tempoBleuHpEur };
}

function computeZubadanCop(outdoorTemp: number, flowTemp: number, isDhw: boolean): number {
  const effectiveFlow = isDhw ? Math.max(flowTemp, 52) : flowTemp;
  // Carnot-inspired empirical curve for Mitsubishi Zubadan R32 (PUZ-SHWM)
  const tempLift = Math.max(12, effectiveFlow - outdoorTemp);
  const baseCop = 6.2 - tempLift * 0.082;
  const coldPenalty = outdoorTemp < -5 ? (Math.abs(outdoorTemp + 5) * 0.035) : 0;
  return round2(clamp(baseCop - coldPenalty, 1.85, 5.4));
}

function buildInitialRealtimeSeries(outdoorBase: number, tariff: TariffConfig): RealtimeSample[] {
  const now = Date.now();
  const samples: RealtimeSample[] = [];
  for (let i = 35; i >= 0; i--) {
    const t = new Date(now - i * 60_000);
    const hour = t.getHours();
    const { isOffPeak, price } = computeCurrentPrice(tariff, hour);
    const wave = Math.sin(i * 0.35) * 0.14 + Math.cos(i * 0.17) * 0.08;
    const outdoor = round1(outdoorBase + Math.sin(i * 0.1) * 0.3);
    const flow = round1(34.2 + wave * 2.2);
    const ret = round1(flow - 4.6);
    const cop = computeZubadanCop(outdoor, flow, false);
    const elecKw = round2(clamp(1.38 + wave, 0.55, 3.2));
    const thermalKw = round2(elecKw * cop);
    samples.push({
      timestamp: t.toISOString(),
      label: t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
      electricalKw: elecKw,
      thermalKw,
      cop,
      outdoorTemp: outdoor,
      flowTemp: flow,
      returnTemp: ret,
      isOffPeak,
      costPerHour: round2(elecKw * price),
    });
  }
  return samples;
}

function buildHourlyHistory(tariff: TariffConfig): EnergyHistoryPoint[] {
  const now = new Date();
  const points: EnergyHistoryPoint[] = [];
  for (let i = 23; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 3600_000);
    const h = d.getHours();
    const { isOffPeak, price } = computeCurrentPrice(tariff, h);
    const outdoor = round1(3.8 + Math.sin(((h - 6) / 24) * Math.PI * 2) * 3.1);
    const dhwCycle = h === 3 || h === 4;
    const flow = dhwCycle ? 53 : interpolateCurve(
      [
        { outdoorTemp: -15, flowTemp: 45 },
        { outdoorTemp: -7, flowTemp: 40 },
        { outdoorTemp: 0, flowTemp: 36 },
        { outdoorTemp: 7, flowTemp: 32 },
        { outdoorTemp: 15, flowTemp: 27 },
      ],
      outdoor
    );
    const cop = computeZubadanCop(outdoor, flow, dhwCycle);
    const elecKwh = round2(dhwCycle ? 2.15 : clamp(1.75 - outdoor * 0.085, 0.52, 2.85));
    const thermalKwh = round2(elecKwh * cop);
    points.push({
      label: `${String(h).padStart(2, '0')}h`,
      dateIso: d.toISOString(),
      elecPeakKwh: isOffPeak ? 0 : elecKwh,
      elecOffPeakKwh: isOffPeak ? elecKwh : 0,
      thermalKwh,
      avgCop: cop,
      avgOutdoorTemp: outdoor,
      costEur: round2(elecKwh * price),
    });
  }
  return points;
}

function buildDailyHistory(tariff: TariffConfig): EnergyHistoryPoint[] {
  const now = new Date();
  const days: EnergyHistoryPoint[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400_000);
    const outdoor = round1(4.2 + Math.sin(i * 0.65) * 3.4);
    const totalElec = round2(clamp(28.5 - outdoor * 1.45, 11.4, 41.2));
    const offPeakRatio = 0.38 + (Math.cos(i) * 0.04);
    const elecOffPeak = round2(totalElec * offPeakRatio);
    const elecPeak = round2(totalElec - elecOffPeak);
    const cop = round2(clamp(3.65 + outdoor * 0.08, 2.65, 4.45));
    const thermal = round2(totalElec * cop);
    const costEur = round2(elecPeak * tariff.hpPriceEur + elecOffPeak * tariff.hcPriceEur);
    days.push({
      label: d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
      dateIso: d.toISOString(),
      elecPeakKwh: elecPeak,
      elecOffPeakKwh: elecOffPeak,
      thermalKwh: thermal,
      avgCop: cop,
      avgOutdoorTemp: outdoor,
      costEur,
    });
  }
  return days;
}

function buildMonthlyHistory(): EnergyHistoryPoint[] {
  const months = [
    { label: 'Jan', elec: 642, outdoor: 2.1, cop: 3.38 },
    { label: 'Fév', elec: 548, outdoor: 4.0, cop: 3.62 },
    { label: 'Mar', elec: 412, outdoor: 7.4, cop: 4.05 },
    { label: 'Avr', elec: 245, outdoor: 11.2, cop: 4.42 },
    { label: 'Mai', elec: 118, outdoor: 15.1, cop: 4.78 },
    { label: 'Juin', elec: 64, outdoor: 19.2, cop: 4.95 },
    { label: 'Juil', elec: 58, outdoor: 21.8, cop: 5.05 },
    { label: 'Août', elec: 56, outdoor: 21.4, cop: 5.02 },
    { label: 'Sept', elec: 102, outdoor: 16.5, cop: 4.71 },
    { label: 'Oct', elec: 268, outdoor: 11.8, cop: 4.35 },
    { label: 'Nov', elec: 476, outdoor: 6.4, cop: 3.88 },
    { label: 'Déc', elec: 615, outdoor: 3.2, cop: 3.51 },
  ];
  return months.map((m, idx) => {
    const hc = round2(m.elec * 0.41);
    const hp = round2(m.elec - hc);
    return {
      label: m.label,
      dateIso: new Date(2026, idx, 1).toISOString(),
      elecPeakKwh: hp,
      elecOffPeakKwh: hc,
      thermalKwh: round2(m.elec * m.cop),
      avgCop: m.cop,
      avgOutdoorTemp: m.outdoor,
      costEur: round2(hp * 0.27 + hc * 0.2068),
    };
  });
}

export function buildMirrorHistoryFromHourly(
  hourly: EnergyHistoryPoint[],
  opts: {
    roomZ1: number;
    targetZ1: number;
    roomZ2: number;
    targetZ2: number;
    tankTemp: number;
    targetTank: number;
    curveZ1: CurvePoint[];
    outdoorFallback: number;
    activeZ1: boolean;
    activeZ2: boolean;
    opMode: OperationMode;
  }
): MirrorHistoryPoint[] {
  return hourly.map((pt, idx) => {
    const out = pt.avgOutdoorTemp ?? opts.outdoorFallback;
    const isLast = idx === hourly.length - 1;
    const totalElec = pt.elecPeakKwh + pt.elecOffPeakKwh;
    const hourNum = Number.parseInt(pt.label, 10);
    const isDhwHour = isLast
      ? opts.opMode === 'dhw'
      : totalElec > 0.3 && (hourNum === 3 || hourNum === 4);
    const isHeating = isLast
      ? opts.opMode === 'heating_z1' || opts.opMode === 'heating_z2' || opts.opMode === 'heating_both'
      : totalElec > 0.12 && !isDhwHour;
    const wave = Math.sin(idx * 0.55) * 0.25;
    const flow = isDhwHour
      ? Math.max(50, round1(opts.tankTemp + 5.5))
      : isHeating
      ? interpolateCurve(opts.curveZ1, out)
      : 22.5;
    const ret = isHeating || isDhwHour ? Math.max(19, round1(flow - 4.4)) : round1(flow - 0.6);

    return {
      timestamp: pt.dateIso,
      label: pt.label,
      roomTempZ1: isLast ? opts.roomZ1 : round1(opts.roomZ1 + wave * 0.6),
      targetTempZ1: opts.targetZ1,
      roomTempZ2: isLast ? opts.roomZ2 : round1(opts.roomZ2 - wave * 0.5),
      targetTempZ2: opts.targetZ2,
      tankTemp: isLast ? opts.tankTemp : round1(opts.tankTemp - (isDhwHour ? 2.5 : 0.3 * Math.cos(idx * 0.3))),
      targetTankTemp: opts.targetTank,
      flowTemp: flow,
      returnTemp: ret,
      outdoorTemp: out,
      mode: isDhwHour ? 'dhw' : isHeating ? 'heating' : 'idle',
      activeZone: !isHeating ? 'none' : opts.activeZ1 && opts.activeZ2 ? 'both' : opts.activeZ2 ? 'z2' : 'z1',
    };
  });
}

export function dissociateZones(params: {
  operationMode: OperationMode;
  roomZ1: number;
  targetZ1: number;
  roomZ2: number;
  targetZ2: number;
  hasZone2: boolean;
  controlModeZ1: string;
  controlModeZ2: string;
  explicitIdleZ1?: boolean;
  explicitIdleZ2?: boolean;
  explicitPumpZ1?: boolean;
  explicitPumpZ2?: boolean;
  explicitFlowZ1?: number;
  explicitFlowZ2?: number;
  explicitOpZone1?: string;
  explicitOpZone2?: string;
  flowTemp?: number;
  returnTemp?: number;
  flowTempIsReal?: boolean;
  prevDeltaT?: number;
  thermalPowerW?: number;
  circulatorRunning?: boolean;
}): {
  z1Active: boolean;
  z2Active: boolean;
  z1Reason: string;
  z2Reason: string;
  refinedOperationMode: OperationMode;
} {
  const {
    operationMode,
    roomZ1,
    targetZ1,
    roomZ2,
    targetZ2,
    hasZone2,
    controlModeZ1,
    controlModeZ2,
    explicitIdleZ1,
    explicitIdleZ2,
    explicitPumpZ1,
    explicitPumpZ2,
    explicitFlowZ1,
    explicitFlowZ2,
    explicitOpZone1,
    explicitOpZone2,
    flowTemp,
    returnTemp,
    flowTempIsReal,
    prevDeltaT,
    thermalPowerW,
    circulatorRunning,
  } = params;

  if (operationMode === 'off') {
    return {
      z1Active: false,
      z2Active: false,
      z1Reason: 'PAC arrêtée',
      z2Reason: 'PAC arrêtée',
      refinedOperationMode: 'off',
    };
  }
  if (operationMode === 'holiday') {
    return {
      z1Active: false,
      z2Active: false,
      z1Reason: 'Mode hors-gel / vacances',
      z2Reason: 'Mode hors-gel / vacances',
      refinedOperationMode: 'holiday',
    };
  }
  if (operationMode === 'dhw') {
    return {
      z1Active: false,
      z2Active: false,
      z1Reason: 'En pause · Priorité ballon ECS',
      z2Reason: 'En pause · Priorité ballon ECS',
      refinedOperationMode: 'dhw',
    };
  }
  if (operationMode === 'idle') {
    return {
      z1Active: false,
      z2Active: false,
      z1Reason: 'PAC en veille · Consigne atteinte',
      z2Reason: 'PAC en veille · Consigne atteinte',
      refinedOperationMode: 'idle',
    };
  }

  if (!hasZone2) {
    return {
      z1Active: true,
      z2Active: false,
      z1Reason: 'Chauffe active Zone 1',
      z2Reason: 'Zone 2 désactivée',
      refinedOperationMode: operationMode === 'defrost' ? 'defrost' : 'heating_z1',
    };
  }

  // 1. Explicit per-zone idle/standby, operation status, or pump flags from MELCloud if ever exposed
  const op1Norm = (explicitOpZone1 ?? '').toLowerCase();
  const op2Norm = (explicitOpZone2 ?? '').toLowerCase();
  const op1ExplicitStop =
    op1Norm.includes('stop') ||
    op1Norm.includes('idle') ||
    op1Norm.includes('standby') ||
    op1Norm.includes('inactive') ||
    op1Norm === 'off';
  const op2ExplicitStop =
    op2Norm.includes('stop') ||
    op2Norm.includes('idle') ||
    op2Norm.includes('standby') ||
    op2Norm.includes('inactive') ||
    op2Norm === 'off';

  const pumpDiffers =
    explicitPumpZ1 !== undefined &&
    explicitPumpZ2 !== undefined &&
    explicitPumpZ1 !== explicitPumpZ2;

  if (
    explicitIdleZ1 !== undefined ||
    explicitIdleZ2 !== undefined ||
    op1ExplicitStop !== op2ExplicitStop ||
    pumpDiffers
  ) {
    const z1Active =
      explicitIdleZ1 !== undefined
        ? !explicitIdleZ1
        : pumpDiffers
        ? Boolean(explicitPumpZ1)
        : !op1ExplicitStop;
    const z2Active =
      explicitIdleZ2 !== undefined
        ? !explicitIdleZ2
        : pumpDiffers
        ? Boolean(explicitPumpZ2)
        : !op2ExplicitStop;
    return {
      z1Active,
      z2Active,
      z1Reason: z1Active
        ? 'Chauffe active · Statut Zone 1 MELCloud'
        : 'Zone 1 à l’arrêt (statut MELCloud)',
      z2Reason: z2Active
        ? 'Chauffe active · Statut Zone 2 MELCloud'
        : 'Zone 2 à l’arrêt (statut MELCloud)',
      refinedOperationMode:
        operationMode === 'defrost'
          ? 'defrost'
          : z1Active && z2Active
          ? 'heating_both'
          : z2Active
          ? 'heating_z2'
          : z1Active
          ? 'heating_z1'
          : 'idle',
    };
  }

  // 2. Compare explicit per-zone flow temps if real hardware sensors exist (>= 2.5°C difference)
  if (
    explicitFlowZ1 !== undefined &&
    explicitFlowZ2 !== undefined &&
    Math.abs(explicitFlowZ1 - explicitFlowZ2) >= 2.5
  ) {
    const z1Active = explicitFlowZ1 > explicitFlowZ2;
    const z2Active = !z1Active;
    return {
      z1Active,
      z2Active,
      z1Reason: z1Active
        ? `Départ Zone 1 chaud (${explicitFlowZ1.toFixed(1)} °C)`
        : `Circuit Zone 1 fermé (${explicitFlowZ1.toFixed(1)} °C)`,
      z2Reason: z2Active
        ? `Départ Zone 2 chaud (${explicitFlowZ2.toFixed(1)} °C)`
        : `Circuit Zone 2 fermé (${explicitFlowZ2.toFixed(1)} °C)`,
      refinedOperationMode: z1Active ? 'heating_z1' : 'heating_z2',
    };
  }

  // 3. Explicit single-zone mode (simulation or pre-refined mode)
  const gap1 = round1(targetZ1 - roomZ1); // > 0 = ambient below setpoint
  const gap2 = round1(targetZ2 - roomZ2);
  const deltaT =
    flowTemp !== undefined && returnTemp !== undefined
      ? round1(Math.max(0, flowTemp - returnTemp))
      : undefined;
  const deltaTRise =
    deltaT !== undefined && prevDeltaT !== undefined
      ? round1(deltaT - prevDeltaT)
      : undefined;

  const hydraulicSuffix =
    deltaT !== undefined && flowTempIsReal
      ? ` (${flowTemp?.toFixed(1)}°→${returnTemp?.toFixed(1)}° · ΔT ${deltaT.toFixed(1)} K)`
      : deltaT !== undefined && deltaT >= 1.2
      ? ` (ΔT ${deltaT.toFixed(1)} K)`
      : '';

  if (operationMode === 'heating_z2') {
    return {
      z1Active: false,
      z2Active: true,
      z1Reason: `Zone 1 en veille (${roomZ1.toFixed(1)}° / ${targetZ1.toFixed(1)}°)`,
      z2Reason: `Chauffe active Salon Suz${hydraulicSuffix}`,
      refinedOperationMode: 'heating_z2',
    };
  }

  if (operationMode === 'heating_z1') {
    return {
      z1Active: true,
      z2Active: false,
      z1Reason: `Chauffe active Maison${hydraulicSuffix}`,
      z2Reason: `Zone 2 en veille (${roomZ2.toFixed(1)}° / ${targetZ2.toFixed(1)}°)`,
      refinedOperationMode: 'heating_z1',
    };
  }

  // 4. Real hydraulic signature (Départ / Retour from MELCloud internaltemperatures + thermal kW)
  // Remember: Zone 1 (16 radiateurs) runs HeatCurve / hysteresis even when rounded ambient >= setpoint.
  // Never turn off Zone 1 purely because roomZ1 >= targetZ1 when ΔT or kW shows multi-radiator load!
  const highThermalPower = thermalPowerW !== undefined && thermalPowerW >= 2800;
  const lowThermalPower =
    thermalPowerW !== undefined && thermalPowerW > 0 && thermalPowerW < 2600;

  let z1Active = true;
  let z2Active = true;
  let z1Reason = 'Chauffe active';
  let z2Reason = 'Chauffe active';

  if (
    flowTempIsReal &&
    flowTemp !== undefined &&
    returnTemp !== undefined &&
    deltaT !== undefined
  ) {
    const flowHot = flowTemp >= 25.5;
    const z1HydraulicActive =
      flowHot &&
      (deltaT >= 3.2 ||
        (deltaTRise !== undefined && deltaTRise >= 0.8 && deltaT >= 2.4) ||
        highThermalPower);

    const z2OnlyHydraulic =
      flowHot &&
      deltaT > 0 &&
      deltaT < 2.8 &&
      (thermalPowerW === undefined || thermalPowerW < 2800);

    if (z1HydraulicActive) {
      z1Active = true;
      z1Reason =
        deltaTRise !== undefined && deltaTRise >= 0.8
          ? `Ouverture Z1 détectée (ΔT +${deltaTRise.toFixed(1)} K)${hydraulicSuffix}`
          : `Signature 16 radiateurs active${hydraulicSuffix}`;

      if (controlModeZ2 === 'room_thermostat' && gap2 <= -0.5 && gap1 >= 0) {
        z2Active = false;
        z2Reason = `Consigne atteinte (${roomZ2.toFixed(1)}° / ${targetZ2.toFixed(1)}°)`;
      } else if (gap2 <= -1.0) {
        z2Active = false;
        z2Reason = `Consigne dépassée (+${Math.abs(gap2).toFixed(1)} °C)`;
      } else {
        z2Active = true;
        z2Reason =
          gap2 > 0
            ? `Demande active (-${gap2.toFixed(1)} °C)${hydraulicSuffix}`
            : `Maintien Salon Suz${hydraulicSuffix}`;
      }
    } else if (z2OnlyHydraulic) {
      if (controlModeZ1 === 'room_thermostat' && gap1 >= 0.5 && gap2 <= -0.5) {
        z1Active = true;
        z2Active = false;
        z1Reason = `Demande active Z1 (-${gap1.toFixed(1)} °C)${hydraulicSuffix}`;
        z2Reason = `Consigne dépassée Z2 (+${Math.abs(gap2).toFixed(1)} °C)`;
      } else if (gap1 >= 0.5 && controlModeZ1 === 'room_thermostat') {
        z1Active = true;
        z2Active = true;
        z1Reason = `Démarrage Z1 (-${gap1.toFixed(1)} °C)${hydraulicSuffix}`;
        z2Reason = `Chauffe active Salon Suz${hydraulicSuffix}`;
      } else {
        z1Active = false;
        z2Active = true;
        z1Reason = `Faible dissipation hydraulique${hydraulicSuffix} · Z1 présumée en veille`;
        z2Reason = `Signature 1 radiateur Salon Suz${hydraulicSuffix}`;
      }
    } else if (lowThermalPower && gap1 <= -0.3 && gap2 >= 0.2) {
      z1Active = false;
      z2Active = true;
      z1Reason = `Charge faible (${(thermalPowerW / 1000).toFixed(1)} kW)${hydraulicSuffix} · Z1 présumée en veille`;
      z2Reason = `Demande active (-${gap2.toFixed(1)} °C)${hydraulicSuffix}`;
    } else if (gap2 <= -0.5 && gap1 >= 0.3 && controlModeZ2 === 'room_thermostat') {
      z1Active = true;
      z2Active = false;
      z1Reason = `Chauffe active Maison${hydraulicSuffix}`;
      z2Reason = `Consigne dépassée (+${Math.abs(gap2).toFixed(1)} °C)`;
    } else if (gap1 <= -0.5 && gap2 >= 0.3 && controlModeZ1 === 'room_thermostat') {
      z1Active = false;
      z2Active = true;
      z1Reason = `Consigne dépassée (+${Math.abs(gap1).toFixed(1)} °C)`;
      z2Reason = `Demande active (-${gap2.toFixed(1)} °C)${hydraulicSuffix}`;
    } else {
      z1Active = true;
      z2Active = true;
      z1Reason = `Chauffe / loi d’eau active${hydraulicSuffix}`;
      z2Reason = `Chauffe / maintien actif${hydraulicSuffix}`;
    }
  } else {
    // 5. Fallback without real Départ/Retour sensors (do NOT falsely force Z1 OFF on 0.5°C rounding or HeatCurve)
    const hydraulicConfirm =
      circulatorRunning === true ||
      highThermalPower ||
      (thermalPowerW !== undefined && thermalPowerW >= 250);

    if (lowThermalPower && gap1 <= -0.3 && gap2 >= 0.3) {
      z1Active = false;
      z2Active = true;
      z1Reason = `Charge faible (${(thermalPowerW / 1000).toFixed(1)} kW) · Z1 présumée en veille`;
      z2Reason = `Demande active (-${gap2.toFixed(1)} °C) · Salon Suz`;
    } else if (controlModeZ1 === 'room_thermostat' && gap1 <= -0.5 && gap2 >= 0.5) {
      z1Active = false;
      z2Active = true;
      z1Reason = `Consigne dépassée (+${Math.abs(gap1).toFixed(1)} °C)`;
      z2Reason = `Demande active (-${gap2.toFixed(1)} °C)`;
    } else if (controlModeZ2 === 'room_thermostat' && gap2 <= -0.5 && gap1 >= 0.5) {
      z1Active = true;
      z2Active = false;
      z1Reason = `Demande active (-${gap1.toFixed(1)} °C)`;
      z2Reason = `Consigne dépassée (+${Math.abs(gap2).toFixed(1)} °C)`;
    } else if (hydraulicConfirm || gap1 > 0 || gap2 > 0 || controlModeZ1 === 'compensation_curve') {
      z1Active = true;
      z2Active = true;
      z1Reason =
        controlModeZ1 === 'compensation_curve'
          ? 'Chauffe active (Loi d’eau · sonde Départ/Retour non reçue)'
          : 'Chauffe active (sans capteur circulateur dédié)';
      z2Reason =
        gap2 > 0
          ? `Demande active (-${gap2.toFixed(1)} °C)`
          : 'Chauffe / maintien actif (sans capteur circulateur dédié)';
    } else {
      z1Active = false;
      z2Active = false;
      z1Reason = `Consignes atteintes (${roomZ1.toFixed(1)}° / ${targetZ1.toFixed(1)}°)`;
      z2Reason = `Consignes atteintes (${roomZ2.toFixed(1)}° / ${targetZ2.toFixed(1)}°)`;
    }
  }

  const refinedOperationMode: OperationMode =
    operationMode === 'defrost'
      ? 'defrost'
      : z1Active && z2Active
      ? 'heating_both'
      : z2Active
      ? 'heating_z2'
      : z1Active
      ? 'heating_z1'
      : 'idle';

  return { z1Active, z2Active, z1Reason, z2Reason, refinedOperationMode };
}

export function createInitialEcodanState(): EcodanState {
  const tariff: TariffConfig = {
    plan: 'base',
    basePriceEur: 0.2516,
    hpPriceEur: 0.27,
    hcPriceEur: 0.2068,
    hcStartHour: 22,
    hcEndHour: 6,
    tempoColorToday: 'bleu',
    tempoBleuHpEur: 0.1609,
    tempoBleuHcEur: 0.1296,
    tempoBlancHpEur: 0.1894,
    tempoBlancHcEur: 0.1486,
    tempoRougeHpEur: 0.7562,
    tempoRougeHcEur: 0.1568,
    currentIsOffPeak: false,
    currentPriceEurPerKwh: 0.2516,
  };

  const nowHour = new Date().getHours();
  const priceInfo = computeCurrentPrice(tariff, nowHour);
  tariff.currentIsOffPeak = priceInfo.isOffPeak;
  tariff.currentPriceEurPerKwh = priceInfo.price;

  const outdoorTemp = 4.2;
  const zone1Curve: CurvePoint[] = [
    { outdoorTemp: -15, flowTemp: 52 },
    { outdoorTemp: -7, flowTemp: 47 },
    { outdoorTemp: 0, flowTemp: 42 },
    { outdoorTemp: 7, flowTemp: 37 },
    { outdoorTemp: 15, flowTemp: 30 },
  ];
  const zone2Curve: CurvePoint[] = [
    { outdoorTemp: -15, flowTemp: 55 },
    { outdoorTemp: -7, flowTemp: 50 },
    { outdoorTemp: 0, flowTemp: 45 },
    { outdoorTemp: 7, flowTemp: 40 },
    { outdoorTemp: 15, flowTemp: 33 },
  ];

  const hourlyHistory = buildHourlyHistory(tariff);
  const dailyElec = round2(hourlyHistory.reduce((acc, p) => acc + p.elecPeakKwh + p.elecOffPeakKwh, 0));
  const dailyThermal = round2(hourlyHistory.reduce((acc, p) => acc + p.thermalKwh, 0));
  const dailyCost = round2(hourlyHistory.reduce((acc, p) => acc + p.costEur, 0));

  const rules: AutomationRule[] = [
    {
      id: 'rule-dhw-hc',
      title: 'Production ECS prioritaire en Heures Creuses',
      description: 'Relance le ballon à 52 °C entre 02h00 et 05h30 et bascule en mode Éco durant les Heures Pleines.',
      enabled: true,
      triggerSummary: 'Plage HC (22h00 – 06h00)',
      actionSummary: 'ECS 52 °C · Mode Normal',
      category: 'dhw',
      lastTriggeredAt: new Date(Date.now() - 7 * 3600_000).toISOString(),
    },
    {
      id: 'rule-tempo-red',
      title: 'Effacement automatique Jour Rouge Tempo',
      description: 'Abaisse la consigne Zone 1 de 1,5 °C pendant les Heures Pleines des jours Rouges pour limiter le kWh à 0,756 €.',
      enabled: true,
      triggerSummary: 'Tempo Rouge · 06h00 – 22h00',
      actionSummary: 'Consigne -1,5 °C · Loi d’eau Éco',
      category: 'tariff',
      lastTriggeredAt: null,
    },
    {
      id: 'rule-preheat-hc',
      title: 'Stockage thermique pré-aube sur plancher chauffant',
      description: 'Anticipe +0,5 °C à 04h30 sur la Zone 1 pour profiter de l’inertie de la dalle avant le passage en Heures Pleines.',
      enabled: false,
      triggerSummary: '04h30 – 06h00 (HC)',
      actionSummary: 'Zone 1 +0,5 °C',
      category: 'tariff',
      lastTriggeredAt: null,
    },
    {
      id: 'rule-cop-guard',
      title: 'Optimisation dynamique départ d’eau',
      description: 'Limite la température de départ maximale à 42 °C tant que l’ambiance reste à moins de 0,4 °C de la consigne.',
      enabled: true,
      triggerSummary: 'COP < 2,8 ou ΔT < 3 K',
      actionSummary: 'Plafond départ 42 °C',
      category: 'efficiency',
      lastTriggeredAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    },
  ];

  const targetFlow1 = interpolateCurve(zone1Curve, outdoorTemp);
  const cop = computeZubadanCop(outdoorTemp, targetFlow1, false);
  const elecW = 1380;

  return {
    power: true,
    readOnlyMode: true,
    holidayMode: false,
    operationMode: 'heating_both',
    connection: {
      source: 'simulation',
      connected: true,
      accountLabel: 'Mode Simulation Zubadan (Temps réel actif)',
      deviceId: 'ECODAN-ZUBADAN-14',
      unitModel: 'Mitsubishi Ecodan Zubadan 14 kW · Ballon 300 L',
      wifiAdapter: 'MAC-597IF-E (MELCloud Home)',
      controllerVersion: 'FTC5 / FTC6',
      lastSyncAt: new Date().toISOString(),
      pollingIntervalSec: 5,
      lastError: null,
    },
    telemetry: {
      electricalPowerW: elecW,
      thermalPowerW: Math.round(elecW * cop),
      instantCop: cop,
      seasonalCop: 4.14,
      compressorFreqHz: 46,
      compressorModulationPct: 48,
      flashInjectionActive: outdoorTemp <= -7,
      defrostActive: false,
      primaryFlowLpm: 16.4,
      outdoorTemp,
      deltaTK: 4.6,
      silentMode: false,
      dailyElecKwh: dailyElec,
      dailyThermalKwh: dailyThermal,
      dailyCostEur: dailyCost,
      monthlyProjectedEur: round2(dailyCost * 30),
      dailyFreeAirKwh: round2(Math.max(0, dailyThermal - dailyElec)),
      waterPressureBar: 1.7,
      circulatorActive: true,
    },
    zone1: {
      id: 1,
      name: 'Zone 1 · Maison (16 radiateurs)',
      enabled: true,
      emitterType: 'radiateurs',
      roomTemp: 20.8,
      targetRoomTemp: 21.0,
      flowTemp: targetFlow1,
      targetFlowTemp: targetFlow1,
      returnTemp: round1(targetFlow1 - 4.6),
      controlMode: 'compensation_curve',
      curve: zone1Curve,
      activeHeating: true,
      heatingReason: 'Demande active (-0.2 °C)',
    },
    zone2: {
      id: 2,
      name: 'Zone 2 · Salon Suz (1 radiateur)',
      enabled: true,
      emitterType: 'radiateurs',
      roomTemp: 19.3,
      targetRoomTemp: 19.5,
      flowTemp: 41.2,
      targetFlowTemp: interpolateCurve(zone2Curve, outdoorTemp),
      returnTemp: 35.8,
      controlMode: 'compensation_curve',
      curve: zone2Curve,
      activeHeating: true,
      heatingReason: 'Demande active (-0.2 °C)',
    },
    dhw: {
      tankTemp: 48.6,
      targetTankTemp: 50.0,
      mode: 'normal',
      forcedBoost: false,
      tankVolumeLiters: 300,
      legionellaNextAt: 'Dimanche · 03h00',
    },
    tariff,
    rules,
    realtimeSeries: buildInitialRealtimeSeries(outdoorTemp, tariff),
    hourlyHistory,
    dailyHistory: buildDailyHistory(tariff),
    monthlyHistory: buildMonthlyHistory(),
    wifi: {
      rssiDbm: -61,
      qualityPct: 78,
      qualityLabel: 'Excellent',
      adapterModel: 'MAC-597IF-E (MELCloud Home)',
      lastCommunicationAt: new Date().toISOString(),
      online: true,
    } satisfies WifiDiagnostics,
    errorLog: [
      {
        timestamp: new Date().toISOString(),
        code: 'OK',
        severity: 'info',
        message: 'Aucun défaut FTC ni anomalie de communication détectée.',
      },
    ] satisfies MelcloudErrorEntry[],
    mirrorHistory: buildMirrorHistoryFromHourly(hourlyHistory, {
      roomZ1: 20.8,
      targetZ1: 21.0,
      roomZ2: 19.3,
      targetZ2: 19.5,
      tankTemp: 48.6,
      targetTank: 50.0,
      curveZ1: zone1Curve,
      outdoorFallback: outdoorTemp,
      activeZ1: true,
      activeZ2: true,
      opMode: 'heating_both',
    }),
  };
}

export function stepSimulation(state: EcodanState): EcodanState {
  if (state.connection.source !== 'simulation') {
    return state;
  }

  const now = new Date();
  const priceInfo = computeCurrentPrice(state.tariff, now.getHours());
  state.tariff.currentIsOffPeak = priceInfo.isOffPeak;
  state.tariff.currentPriceEurPerKwh = priceInfo.price;

  // Drift outdoor temperature slightly
  const outdoorJitter = (Math.random() - 0.5) * 0.12;
  const outdoor = round1(clamp(state.telemetry.outdoorTemp + outdoorJitter, -16, 22));
  state.telemetry.outdoorTemp = outdoor;

  // Update target flow temps if in compensation curve mode
  if (state.zone1.controlMode === 'compensation_curve') {
    state.zone1.targetFlowTemp = interpolateCurve(state.zone1.curve, outdoor);
  }
  if (state.zone2.controlMode === 'compensation_curve') {
    state.zone2.targetFlowTemp = interpolateCurve(state.zone2.curve, outdoor);
  }

  // Determine active operation mode
  let opMode: OperationMode = 'idle';
  if (!state.power) {
    opMode = 'off';
  } else if (state.holidayMode) {
    opMode = 'holiday';
  } else if (state.dhw.forcedBoost || state.dhw.tankTemp < state.dhw.targetTankTemp - 4.0) {
    opMode = 'dhw';
  } else if (state.zone1.roomTemp < state.zone1.targetRoomTemp + 0.3 && state.zone2.enabled && state.zone2.roomTemp < state.zone2.targetRoomTemp + 0.3) {
    opMode = 'heating_both';
  } else if (state.zone1.roomTemp < state.zone1.targetRoomTemp + 0.4) {
    opMode = 'heating_z1';
  } else if (state.zone2.enabled && state.zone2.roomTemp < state.zone2.targetRoomTemp + 0.3) {
    opMode = 'heating_z2';
  } else {
    opMode = 'idle';
  }

  if (state.power && !state.holidayMode && outdoor <= 2.5 && state.telemetry.defrostActive && Math.random() < 0.5) {
    opMode = 'defrost';
  }

  const dissoc = dissociateZones({
    operationMode: opMode,
    roomZ1: state.zone1.roomTemp,
    targetZ1: state.zone1.targetRoomTemp,
    roomZ2: state.zone2.roomTemp,
    targetZ2: state.zone2.targetRoomTemp,
    hasZone2: state.zone2.enabled,
    controlModeZ1: state.zone1.controlMode,
    controlModeZ2: state.zone2.controlMode,
    flowTemp: state.zone1.flowTemp,
    returnTemp: state.zone1.returnTemp,
    flowTempIsReal: true,
    thermalPowerW: state.telemetry.thermalPowerW,
    circulatorRunning: state.telemetry.primaryFlowLpm > 0,
  });
  state.operationMode = dissoc.refinedOperationMode;
  opMode = dissoc.refinedOperationMode;
  state.zone1.activeHeating = dissoc.z1Active;
  state.zone1.heatingReason = dissoc.z1Reason;
  state.zone2.activeHeating = dissoc.z2Active;
  state.zone2.heatingReason = dissoc.z2Reason;
  state.telemetry.circulatorActive = opMode !== 'off' && opMode !== 'idle';
  state.telemetry.waterPressureBar = 1.7;

  // Compute compressor modulation & electrical/thermal powers
  let targetElecW = 42; // Standby FTC6 + circulators
  let compressorHz = 0;
  let modPct = 0;
  let flowTemp = state.zone1.flowTemp;
  let deltaT = 0.8;

  if (opMode === 'dhw') {
    const gap = Math.max(1, state.dhw.targetTankTemp - state.dhw.tankTemp);
    modPct = Math.round(clamp(55 + gap * 6, 45, state.telemetry.silentMode ? 70 : 95));
    compressorHz = Math.round(modPct * 0.92);
    targetElecW = Math.round(1250 + modPct * 18 + (Math.random() - 0.5) * 40);
    flowTemp = round1(clamp(state.dhw.tankTemp + 7.5, 44, 60));
    deltaT = 5.4;
    state.dhw.tankTemp = round1(clamp(state.dhw.tankTemp + 0.08, 25, state.dhw.targetTankTemp + 0.5));
    if (state.dhw.forcedBoost && state.dhw.tankTemp >= state.dhw.targetTankTemp) {
      state.dhw.forcedBoost = false;
    }
  } else if (opMode === 'heating_z1' || opMode === 'heating_z2' || opMode === 'heating_both') {
    const heatGap = Math.max(0.2, state.zone1.targetRoomTemp - state.zone1.roomTemp + 0.35);
    const outdoorLoad = clamp((17 - outdoor) / 28, 0.18, 1);
    const rawMod = (heatGap * 32 + outdoorLoad * 52);
    modPct = Math.round(clamp(rawMod, 24, state.telemetry.silentMode ? 68 : 96));
    compressorHz = Math.round(modPct * 0.88);
    targetElecW = Math.round(480 + modPct * 24 + (Math.random() - 0.5) * 35);
    const targetFlow = opMode === 'heating_z2' ? state.zone2.targetFlowTemp : state.zone1.targetFlowTemp;
    flowTemp = round1(state.zone1.flowTemp + (targetFlow - state.zone1.flowTemp) * 0.35);
    deltaT = round1(clamp(3.6 + (modPct / 100) * 2.4, 3.2, 6.2));
    state.zone1.roomTemp = round1(clamp(state.zone1.roomTemp + (state.zone1.targetRoomTemp - state.zone1.roomTemp) * 0.04, 14, 26));
    if (state.zone2.enabled) {
      state.zone2.roomTemp = round1(clamp(state.zone2.roomTemp + (state.zone2.targetRoomTemp - state.zone2.roomTemp) * 0.04, 14, 26));
    }
    // Natural slow DHW tank cooling
    state.dhw.tankTemp = round1(clamp(state.dhw.tankTemp - 0.008, 30, 62));
  } else {
    // Idle or off
    flowTemp = round1(Math.max(21.5, state.zone1.flowTemp - 0.25));
    state.zone1.roomTemp = round1(clamp(state.zone1.roomTemp - 0.015, 14, 26));
    state.dhw.tankTemp = round1(clamp(state.dhw.tankTemp - 0.008, 30, 62));
  }

  const cop = opMode === 'off' || opMode === 'idle'
    ? 0
    : computeZubadanCop(outdoor, flowTemp, opMode === 'dhw');

  const thermalW = Math.round(targetElecW * cop);

  state.zone1.flowTemp = flowTemp;
  state.zone1.returnTemp = round1(flowTemp - deltaT);
  state.zone2.flowTemp = round1(state.zone2.targetFlowTemp * 0.4 + state.zone2.flowTemp * 0.6);
  state.zone2.returnTemp = round1(state.zone2.flowTemp - (deltaT + 0.6));

  state.telemetry.electricalPowerW = targetElecW;
  state.telemetry.thermalPowerW = thermalW;
  state.telemetry.instantCop = cop;
  state.telemetry.compressorFreqHz = compressorHz;
  state.telemetry.compressorModulationPct = modPct;
  state.telemetry.flashInjectionActive = state.power && outdoor <= -7;
  state.telemetry.defrostActive = state.operationMode === 'defrost';
  state.telemetry.primaryFlowLpm = opMode === 'off' || opMode === 'idle' ? 0 : round1(11.5 + (modPct / 100) * 10.5);
  state.telemetry.deltaTK = deltaT;

  // Incremental 5-second energy accumulation
  const stepHours = 5 / 3600;
  const elecDeltaKwh = (targetElecW / 1000) * stepHours;
  const thermalDeltaKwh = (thermalW / 1000) * stepHours;
  state.telemetry.dailyElecKwh = round2(state.telemetry.dailyElecKwh + elecDeltaKwh);
  state.telemetry.dailyThermalKwh = round2(state.telemetry.dailyThermalKwh + thermalDeltaKwh);
  state.telemetry.dailyCostEur = round2(state.telemetry.dailyCostEur + elecDeltaKwh * priceInfo.price);
  state.telemetry.monthlyProjectedEur = round2(state.telemetry.dailyCostEur * 30);
  state.telemetry.dailyFreeAirKwh = round2(Math.max(0, state.telemetry.dailyThermalKwh - state.telemetry.dailyElecKwh));

  // Append sample to realtimeSeries (keep last 36 points)
  const newSample: RealtimeSample = {
    timestamp: now.toISOString(),
    label: now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    electricalKw: round2(targetElecW / 1000),
    thermalKw: round2(thermalW / 1000),
    cop,
    outdoorTemp: outdoor,
    flowTemp,
    returnTemp: state.zone1.returnTemp,
    isOffPeak: priceInfo.isOffPeak,
    costPerHour: round2((targetElecW / 1000) * priceInfo.price),
  };
  state.realtimeSeries = [...state.realtimeSeries.slice(1), newSample];
  state.connection.lastSyncAt = now.toISOString();

  return state;
}

export function applyControlCommand(state: EcodanState, cmd: ControlCommandPayload): EcodanState {
  if (typeof cmd.power === 'boolean') {
    state.power = cmd.power;
  }
  if (typeof cmd.holidayMode === 'boolean') {
    state.holidayMode = cmd.holidayMode;
  }
  if (typeof cmd.silentMode === 'boolean') {
    state.telemetry.silentMode = cmd.silentMode;
  }
  if (typeof cmd.outdoorTempOverride === 'number' && Number.isFinite(cmd.outdoorTempOverride)) {
    state.telemetry.outdoorTemp = round1(clamp(cmd.outdoorTempOverride, -20, 25));
  }
  if (cmd.zone1) {
    if (typeof cmd.zone1.targetRoomTemp === 'number' && Number.isFinite(cmd.zone1.targetRoomTemp)) {
      state.zone1.targetRoomTemp = round1(clamp(cmd.zone1.targetRoomTemp, 10, 30));
    }
    if (typeof cmd.zone1.targetFlowTemp === 'number' && Number.isFinite(cmd.zone1.targetFlowTemp)) {
      state.zone1.targetFlowTemp = round1(clamp(cmd.zone1.targetFlowTemp, 20, 60));
    }
    if (cmd.zone1.controlMode) {
      state.zone1.controlMode = cmd.zone1.controlMode;
    }
  }
  if (cmd.zone2) {
    if (typeof cmd.zone2.enabled === 'boolean') {
      state.zone2.enabled = cmd.zone2.enabled;
    }
    if (typeof cmd.zone2.targetRoomTemp === 'number' && Number.isFinite(cmd.zone2.targetRoomTemp)) {
      state.zone2.targetRoomTemp = round1(clamp(cmd.zone2.targetRoomTemp, 10, 30));
    }
    if (typeof cmd.zone2.targetFlowTemp === 'number' && Number.isFinite(cmd.zone2.targetFlowTemp)) {
      state.zone2.targetFlowTemp = round1(clamp(cmd.zone2.targetFlowTemp, 20, 60));
    }
    if (cmd.zone2.controlMode) {
      state.zone2.controlMode = cmd.zone2.controlMode;
    }
  }
  if (cmd.dhw) {
    if (typeof cmd.dhw.targetTankTemp === 'number' && Number.isFinite(cmd.dhw.targetTankTemp)) {
      state.dhw.targetTankTemp = round1(clamp(cmd.dhw.targetTankTemp, 35, 60));
    }
    if (cmd.dhw.mode) {
      state.dhw.mode = cmd.dhw.mode;
    }
    if (typeof cmd.dhw.forcedBoost === 'boolean') {
      state.dhw.forcedBoost = cmd.dhw.forcedBoost;
    }
  }
  return stepSimulation(state);
}

function getFranceHour(date: Date): number {
  const str = date.toLocaleString('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    hour12: false,
  });
  const parsed = Number.parseInt(str, 10);
  return Number.isFinite(parsed) ? parsed % 24 : date.getHours();
}

export function recalculateHistoryCosts(state: EcodanState): EcodanState {
  const { tariff } = state;
  state.hourlyHistory = state.hourlyHistory.map((pt) => {
    const h = getFranceHour(new Date(pt.dateIso));
    const { isOffPeak, price } = computeCurrentPrice(tariff, h);
    const total = round2(pt.elecPeakKwh + pt.elecOffPeakKwh);
    return {
      ...pt,
      elecPeakKwh: isOffPeak ? 0 : total,
      elecOffPeakKwh: isOffPeak ? total : 0,
      costEur: round2(total * price),
    };
  });

  const hpRef = tariff.plan === 'base'
    ? tariff.basePriceEur
    : tariff.plan === 'tempo'
    ? (tariff.tempoColorToday === 'rouge' ? tariff.tempoRougeHpEur : tariff.tempoColorToday === 'blanc' ? tariff.tempoBlancHpEur : tariff.tempoBleuHpEur)
    : tariff.hpPriceEur;
  const hcRef = tariff.plan === 'base'
    ? tariff.basePriceEur
    : tariff.plan === 'tempo'
    ? (tariff.tempoColorToday === 'rouge' ? tariff.tempoRougeHcEur : tariff.tempoColorToday === 'blanc' ? tariff.tempoBlancHcEur : tariff.tempoBleuHcEur)
    : tariff.hcPriceEur;

  state.dailyHistory = state.dailyHistory.map((pt) => ({
    ...pt,
    costEur: round2(pt.elecPeakKwh * hpRef + pt.elecOffPeakKwh * hcRef),
  }));

  state.monthlyHistory = state.monthlyHistory.map((pt) => ({
    ...pt,
    costEur: round2(pt.elecPeakKwh * hpRef + pt.elecOffPeakKwh * hcRef),
  }));

  const priceNow = computeCurrentPrice(tariff, getFranceHour(new Date()));
  state.tariff.currentIsOffPeak = priceNow.isOffPeak;
  state.tariff.currentPriceEurPerKwh = priceNow.price;
  state.telemetry.dailyCostEur = round2(state.hourlyHistory.reduce((acc, p) => acc + p.costEur, 0));
  state.telemetry.monthlyProjectedEur = round2(state.telemetry.dailyCostEur * 30);
  return state;
}
