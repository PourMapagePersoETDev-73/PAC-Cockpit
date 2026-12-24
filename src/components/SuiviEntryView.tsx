import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  TrendingDown,
  TrendingUp,
  Minus,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Save,
  Calendar,
  FileSpreadsheet,
  Smartphone,
  FolderSync,
  Loader2,
  EyeOff,
  RotateCcw,
  Thermometer,
  Sparkles,
  Cloud,
  Zap,
} from 'lucide-react';
import type {
  DayEntry,
  EntriesMap,
  FieldKey,
  PacModel,
  ReferenceData,
} from '../types/pac.ts';
import { FIELDS, LABELS } from '../data/initialData.ts';
import {
  addDaysIso,
  computeDay,
  computeDayExtra,
  computeSeasonEquivGaz,
  computeTempProfileCurve,
  diffDaysIso,
  fmtDateFr,
  fmtShortDateFr,
  frNum,
  getDayHistoricalReference,
  getLatestEnteredDate,
  hasN1References,
  parseEcsCycles,
  parseFrFloat,
  todayIso,
  yesterdayIso,
} from '../lib/pacEngine.ts';
import {
  isBraveBrowser,
  isFileSystemAccessSupported,
} from '../lib/excelInPlaceWriter.ts';
import {
  AnnualSavingsGauge,
  DailyGainsBarChart,
  DayComparisonChart,
  ExtraComparisonChart,
  SeasonEquivGazChart,
  TempBandPerfChart,
  TempProfileChart,
} from './Charts.tsx';
import { ChartZoomButton, ChartZoomModal } from './ChartZoomModal.tsx';

interface SuiviEntryViewProps {
  selectedDate: string;
  onChangeDate: (iso: string) => void;
  entries: EntriesMap;
  reference: ReferenceData;
  model: PacModel;
  onSaveDay: (iso: string, entry: DayEntry) => Promise<boolean> | void;
  onSaveBoth?: (
    iso: string,
    entry: DayEntry
  ) => Promise<{ localOk: boolean; excelOk: boolean }>;
  onDeleteDay: (iso: string) => void;
  onExportExcel: () => void;
  onDownloadMobile: () => void;
  onGoToImport: () => void;
  onPrefillFromMelcloud?: (iso: string) => Promise<{ ok: boolean; message: string; entry?: DayEntry }>;
  onBackfillMissingFromMelcloud?: () => Promise<{ ok: boolean; message: string }>;
  onOpenMelcloudConnect?: () => void;
  melcloudConnected?: boolean;
  enedisConfigured?: boolean;
  onPrefillFromEnedis?: (iso: string) => Promise<{ ok: boolean; message: string; entry?: DayEntry }>;
  autoPrefillNotice?: string | null;
  onDismissAutoPrefillNotice?: () => void;
  readOnly?: boolean;
  linkedExcelName?: string | null;
  autoWriteExcel?: boolean;
  writingExcel?: boolean;
  onToggleAutoWriteExcel?: (enabled: boolean) => void;
  onWriteToLinkedExcel?: (opts?: {
    forcePick?: boolean;
    onlyDate?: string;
  }) => Promise<boolean> | void;
  onPatchExcelFile?: (file: File) => Promise<boolean> | void;
  cloudActive?: boolean;
  cloudConfigured?: boolean;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudError?: string | null;
  onConnectCloud?: () => Promise<void>;
}

type FormStrings = Record<FieldKey, string>;

function entryToForm(e?: DayEntry): FormStrings {
  const out = {} as FormStrings;
  for (const k of FIELDS) {
    const v = e?.[k];
    if (v === null || v === undefined) {
      out[k] = '';
    } else if (k === 'remarque') {
      out[k] = String(v);
    } else {
      out[k] = String(v).replace('.', ',');
    }
  }
  return out;
}

export function SuiviEntryView({
  selectedDate,
  onChangeDate,
  entries,
  reference,
  model,
  onSaveDay,
  onSaveBoth,
  onDeleteDay,
  onExportExcel,
  onDownloadMobile,
  onGoToImport,
  onPrefillFromMelcloud,
  onBackfillMissingFromMelcloud,
  onOpenMelcloudConnect,
  melcloudConnected = false,
  enedisConfigured = false,
  onPrefillFromEnedis,
  autoPrefillNotice = null,
  onDismissAutoPrefillNotice,
  readOnly = false,
  linkedExcelName = null,
  autoWriteExcel = false,
  writingExcel = false,
  onToggleAutoWriteExcel,
  onWriteToLinkedExcel,
  onPatchExcelFile,
  cloudActive = false,
  cloudConfigured = false,
  cloudUserEmail = null,
  cloudSyncing = false,
  cloudError = null,
  onConnectCloud,
}: SuiviEntryViewProps) {
  const fsSupported = isFileSystemAccessSupported();
  const isBrave = isBraveBrowser();
  const savedEntry = entries[selectedDate];
  const savedForm = React.useMemo(() => entryToForm(savedEntry), [savedEntry]);

  const [form, setForm] = useState<FormStrings>(() => entryToForm(savedEntry));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [prefillFeedback, setPrefillFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [savingBoth, setSavingBoth] = useState(false);
  const [prefilling, setPrefilling] = useState(false);
  const [prefillingEnedis, setPrefillingEnedis] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'unsaved' | 'local_only' | 'both'>(() =>
    savedEntry ? 'idle' : 'unsaved'
  );
  const [awaitingExcelForReveal, setAwaitingExcelForReveal] = useState(false);
  const [zoomedChart, setZoomedChart] = useState<
    'comparison' | 'gauge' | 'extra' | 'extra_season' | 'extra_profile' | 'daily_gains' | 'temp_bands' | null
  >(null);
  const [aboTtcInput, setAboTtcInput] = useState<string>(() => {
    try {
      return localStorage.getItem('suivi_pac_extra_abo_ttc_v1') || '0,96';
    } catch {
      return '0,96';
    }
  });

  const isDirty = React.useMemo(() => {
    if (readOnly) return false;
    for (const k of FIELDS) {
      if (k === 'remarque') {
        const cur = form.remarque.trim();
        const prev = (savedEntry?.remarque ?? '').trim();
        if (cur !== prev) return true;
      } else {
        const curRaw = form[k].trim();
        const prevVal = savedEntry?.[k] ?? null;
        if (!curRaw) {
          if (prevVal !== null) return true;
        } else {
          const curVal = parseFrFloat(curRaw);
          if (curVal === null || curVal !== prevVal) return true;
        }
      }
    }
    return false;
  }, [readOnly, form, savedEntry]);

  const prevDateRef = React.useRef(selectedDate);
  const isDirtyRef = React.useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    if (prevDateRef.current !== selectedDate) {
      prevDateRef.current = selectedDate;
      setForm(savedForm);
      setFormError(null);
      setSavedNotice(null);
      setPrefillFeedback(null);
      setConfirmDelete(false);
      setAwaitingExcelForReveal(false);
      setSaveStatus(savedEntry ? 'idle' : 'unsaved');
      return;
    }
    if (!isDirtyRef.current) {
      setForm(savedForm);
    }
  }, [selectedDate, savedForm, savedEntry]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const parsedEntry = React.useMemo((): { entry: DayEntry | null; error: string | null } => {
    const e: Partial<DayEntry> = {};
    for (const k of FIELDS) {
      const raw = form[k];
      if (k === 'remarque') {
        e.remarque = raw.trim() ? raw.trim() : null;
      } else {
        const trimmed = raw.trim();
        if (!trimmed) {
          (e as Record<FieldKey, number | null>)[k] = null;
        } else {
          const val = parseFrFloat(trimmed);
          if (val === null) {
            return {
              entry: null,
              error: `Valeur invalide pour « ${LABELS[k]} » : ${raw}`,
            };
          }
          (e as Record<FieldKey, number | null>)[k] = val;
        }
      }
    }
    return { entry: e as DayEntry, error: null };
  }, [form]);

  const isVerdictMasked = !readOnly && (isDirty || awaitingExcelForReveal);
  const verdictEntry = readOnly
    ? savedEntry
    : isVerdictMasked
    ? undefined
    : savedEntry;

  const hasEdf =
    verdictEntry !== undefined &&
    (verdictEntry.edf_kwh !== null || verdictEntry.edf_eur !== null);

  const computed = React.useMemo(() => {
    if (!verdictEntry || !hasEdf) return null;
    return computeDay(reference, selectedDate, verdictEntry);
  }, [verdictEntry, hasEdf, reference, selectedDate]);

  const dayHistRef = React.useMemo(
    () => getDayHistoricalReference(reference, selectedDate),
    [reference, selectedDate]
  );

  const [upcomingHorizon, setUpcomingHorizon] = useState<3 | 7>(3);

  const extraAboTtc = React.useMemo(() => {
    const parsed = parseFrFloat(aboTtcInput);
    return parsed !== null && parsed >= 0 ? parsed : 0.96;
  }, [aboTtcInput]);

  const extraAnalysis = React.useMemo(() => {
    if (isVerdictMasked || !hasEdf) return null;
    return computeDayExtra(
      reference,
      model,
      selectedDate,
      verdictEntry,
      computed,
      extraAboTtc
    );
  }, [
    isVerdictMasked,
    hasEdf,
    reference,
    model,
    selectedDate,
    verdictEntry,
    computed,
    extraAboTtc,
  ]);

  const seasonEquivGaz = React.useMemo(() => {
    const sinceIso = model.kpi.hy0 || '2026-09-15';
    return computeSeasonEquivGaz(reference, model, sinceIso, extraAboTtc);
  }, [reference, model, extraAboTtc]);

  const tempProfile = React.useMemo(
    () => computeTempProfileCurve(reference, model, extraAboTtc),
    [reference, model, extraAboTtc]
  );

  const estimatedEdfEur = React.useMemo(() => {
    if (!parsedEntry.entry) return null;
    if (parsedEntry.entry.edf_eur !== null) return null;
    if (parsedEntry.entry.edf_kwh === null) return null;
    return parsedEntry.entry.edf_kwh * reference.params.pe + reference.params.abo;
  }, [parsedEntry.entry, reference.params]);

  const latestEnteredIso = React.useMemo(
    () => getLatestEnteredDate(entries) ?? todayIso(),
    [entries]
  );

  const validateBeforeSave = (): DayEntry | null => {
    if (parsedEntry.error || !parsedEntry.entry) {
      setFormError(parsedEntry.error || 'Saisie invalide.');
      return null;
    }
    const anyNumeric = FIELDS.some(
      (k) => k !== 'remarque' && parsedEntry.entry![k] !== null
    );
    if (!anyNumeric && !parsedEntry.entry.remarque) {
      setFormError('Renseignez au moins une mesure avant de sauvegarder.');
      return null;
    }
    setFormError(null);
    return parsedEntry.entry;
  };

  const handleSaveBothSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const validEntry = validateBeforeSave();
    if (!validEntry) return;

    if (!onSaveBoth) {
      await handleSaveLocalOnly();
      return;
    }

    setSavingBoth(true);
    try {
      const res = await onSaveBoth(selectedDate, validEntry);
      if (res.localOk) {
        setForm(entryToForm(validEntry));
      }
      if (res.localOk && res.excelOk) {
        setSaveStatus('both');
        setAwaitingExcelForReveal(false);
        setSavedNotice(
          `Journée du ${fmtDateFr(selectedDate)} sauvegardée (${cloudActive ? 'Local + Cloud' : 'Local'} + Suivi_PAC.xlsx).`
        );
        window.setTimeout(() => setSavedNotice(null), 4000);
      } else if (res.localOk) {
        setSaveStatus('local_only');
        setAwaitingExcelForReveal(true);
        setSavedNotice(
          `Données enregistrées pour le ${fmtDateFr(selectedDate)}. Terminez la sauvegarde Excel pour actualiser le Verdict.`
        );
      }
    } finally {
      setSavingBoth(false);
    }
  };

  const handleSaveLocalOnly = async () => {
    const validEntry = validateBeforeSave();
    if (!validEntry) return;

    const ok = await onSaveDay(selectedDate, validEntry);
    if (ok === false) return;

    setForm(entryToForm(validEntry));
    setAwaitingExcelForReveal(false);
    if (autoWriteExcel && linkedExcelName && onWriteToLinkedExcel) {
      const excelOk = await onWriteToLinkedExcel({ onlyDate: selectedDate });
      setSaveStatus(excelOk === true ? 'both' : 'local_only');
    } else {
      setSaveStatus('local_only');
    }
    setSavedNotice(
      `Journée du ${fmtDateFr(selectedDate)} enregistrée${cloudActive ? ' (Local + Cloud)' : ' en local'}.`
    );
    window.setTimeout(() => setSavedNotice(null), 3500);
  };

  const handlePrefillClick = async () => {
    if (!onPrefillFromMelcloud) return;
    setPrefilling(true);
    setFormError(null);
    setPrefillFeedback(null);
    try {
      const res = await onPrefillFromMelcloud(selectedDate);
      if (res.ok && res.entry) {
        const synced = entryToForm(res.entry);
        setForm((prev) => ({
          ...prev,
          temp: synced.temp || prev.temp,
          pac_conso: synced.pac_conso || prev.pac_conso,
          pac_prod: synced.pac_prod || prev.pac_prod,
          cop_aff: synced.cop_aff || prev.cop_aff,
          remarque: synced.remarque || prev.remarque,
        }));
      }
      setPrefillFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setSavedNotice(res.message);
        window.setTimeout(() => setSavedNotice(null), 5000);
        window.setTimeout(() => {
          setPrefillFeedback((cur) => (cur?.ok ? null : cur));
        }, 6500);
      } else {
        setFormError(res.message);
      }
    } finally {
      setPrefilling(false);
    }
  };

  const handlePrefillEnedisClick = async () => {
    if (!onPrefillFromEnedis) return;
    setPrefillingEnedis(true);
    setFormError(null);
    setPrefillFeedback(null);
    try {
      const res = await onPrefillFromEnedis(selectedDate);
      if (res.ok && res.entry) {
        const synced = entryToForm(res.entry);
        setForm((prev) => ({
          ...prev,
          edf_kwh: synced.edf_kwh || prev.edf_kwh,
          edf_eur: synced.edf_eur || prev.edf_eur,
        }));
      }
      setPrefillFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setSavedNotice(res.message);
        window.setTimeout(() => setSavedNotice(null), 5000);
        window.setTimeout(() => {
          setPrefillFeedback((cur) => (cur?.ok ? null : cur));
        }, 6500);
      } else {
        setFormError(res.message);
      }
    } finally {
      setPrefillingEnedis(false);
    }
  };

  const handleBackfillClick = async () => {
    if (!onBackfillMissingFromMelcloud) return;
    setBackfilling(true);
    setFormError(null);
    try {
      const res = await onBackfillMissingFromMelcloud();
      if (res.ok) {
        setSavedNotice(res.message);
        window.setTimeout(() => setSavedNotice(null), 6000);
      } else {
        setFormError(res.message);
      }
    } finally {
      setBackfilling(false);
    }
  };

  const handleWriteExcelAction = async () => {
    if (!onWriteToLinkedExcel) return;
    const ok = await onWriteToLinkedExcel();
    if (ok === true) {
      setAwaitingExcelForReveal(false);
      if (!isDirty && entries[selectedDate]) {
        setSaveStatus('both');
      }
    }
  };

  const handlePatchExcelAction = async (file: File) => {
    if (!onPatchExcelFile) return;
    const ok = await onPatchExcelFile(file);
    if (ok === true) {
      setAwaitingExcelForReveal(false);
      if (!isDirty && entries[selectedDate]) {
        setSaveStatus('both');
      }
    }
  };

  const handleResetDraft = () => {
    setForm(savedForm);
    setFormError(null);
    setAwaitingExcelForReveal(false);
  };

  const handleDelete = () => {
    if (!entries[selectedDate]) return;
    onDeleteDay(selectedDate);
    setForm(entryToForm(undefined));
    setConfirmDelete(false);
    setAwaitingExcelForReveal(false);
    setSaveStatus('unsaved');
    setSavedNotice(`Saisie du ${fmtDateFr(selectedDate)} supprimée.`);
    window.setTimeout(() => setSavedNotice(null), 3000);
  };

  const totalEdfSpend = React.useMemo(
    () => model.hy_days.reduce((s, d) => s + (d.depense || 0), 0),
    [model.hy_days]
  );

  const n1Available = hasN1References(reference);
  const ecsCycles = parseEcsCycles(verdictEntry?.remarque);

  const prevComputed = React.useMemo(() => {
    const prevIso = addDaysIso(selectedDate, -1);
    const prevEntry = entries[prevIso];
    if (!prevEntry) return null;
    return computeDay(reference, prevIso, prevEntry);
  }, [entries, reference, selectedDate]);

  const weekStrip = React.useMemo(
    () => [-3, -2, -1, 0, 1, 2, 3].map((delta) => addDaysIso(selectedDate, delta)),
    [selectedDate]
  );

  const verdictColor =
    computed?.verdict === "Moins cher que d'habitude"
      ? 'text-emerald-700'
      : computed?.verdict === "Plus cher que d'habitude"
      ? 'text-red-700'
      : 'text-amber-700';

  const VerdictIcon =
    computed?.verdict === "Moins cher que d'habitude"
      ? TrendingDown
      : computed?.verdict === "Plus cher que d'habitude"
      ? TrendingUp
      : Minus;

  const needsSaveRed =
    isDirty ||
    !savedEntry ||
    saveStatus === 'unsaved' ||
    saveStatus === 'local_only' ||
    awaitingExcelForReveal;

  const curTodayIso = todayIso();
  const yestIso = yesterdayIso();
  const tomorrowIso = addDaysIso(curTodayIso, 1);
  const afterTomorrowIso = addDaysIso(curTodayIso, 2);
  const daysFromToday = diffDaysIso(curTodayIso, selectedDate);
  const missingDaysGap = diffDaysIso(latestEnteredIso, yestIso);

  const upcomingRows = React.useMemo(() => {
    const out: Array<{
      offset: number;
      iso: string;
      dayLabel: string;
      hist: ReturnType<typeof getDayHistoricalReference>;
      entry: DayEntry | undefined;
    }> = [];
    for (let offset = 0; offset < upcomingHorizon; offset++) {
      const iso = addDaysIso(curTodayIso, offset);
      const dayLabel =
        offset === 0
          ? 'Aujourd’hui'
          : offset === 1
          ? 'Demain'
          : offset === 2
          ? 'Après-demain'
          : `J+${offset}`;
      out.push({
        offset,
        iso,
        dayLabel,
        hist: getDayHistoricalReference(reference, iso),
        entry: entries[iso],
      });
    }
    return out;
  }, [curTodayIso, upcomingHorizon, reference, entries]);
  const yestEntry = entries[yestIso];
  const yestHasPacPrefill = Boolean(
    yestEntry &&
      (yestEntry.pac_conso !== null ||
        yestEntry.pac_prod !== null ||
        yestEntry.temp !== null) &&
      yestEntry.edf_kwh === null &&
      yestEntry.edf_eur === null
  );
  const showFullCatchupBanner =
    !readOnly &&
    missingDaysGap > 0 &&
    (!cloudActive || missingDaysGap >= 2);
  const showSimpleYesterdayHint =
    !readOnly &&
    cloudActive &&
    missingDaysGap === 1 &&
    selectedDate !== yestIso;

  return (
    <div className="space-y-4">
      {showFullCatchupBanner && (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  Suivi arrêté au {fmtDateFr(latestEnteredIso)} ({missingDaysGap} jour
                  {missingDaysGap > 1 ? 's' : ''} jusqu’à hier)
                </div>
                <p className="text-amber-900/90 leading-relaxed">
                  {cloudActive ? (
                    <>
                      Compte Google connecté ({cloudUserEmail}) · complétez les jours manquants depuis MELCloud Home ou importez votre fichier{' '}
                      <strong>Suivi_PAC.xlsx</strong>.
                    </>
                  ) : (
                    <>
                      Les données embarquées par défaut s’arrêtent au 18/11/2026 : connectez votre compte Google Firebase (même base que votre autre appli), importez{' '}
                      <strong>Suivi_PAC.xlsx</strong> ou rattrapez via MELCloud Home.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!cloudActive && cloudConfigured && onConnectCloud && (
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => void onConnectCloud()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {cloudSyncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Cloud className="h-3.5 w-3.5" />
                  )}
                  Récupérer via Google Firebase
                </button>
              )}
              <button
                type="button"
                onClick={onGoToImport}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Importer Suivi_PAC.xlsx
              </button>
              {melcloudConnected && onBackfillMissingFromMelcloud ? (
                <button
                  type="button"
                  disabled={backfilling}
                  onClick={() => void handleBackfillClick()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {backfilling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Rattraper via MELCloud
                </button>
              ) : onOpenMelcloudConnect ? (
                <button
                  type="button"
                  onClick={onOpenMelcloudConnect}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-950 hover:bg-amber-100 transition-colors whitespace-nowrap"
                >
                  Connecter MELCloud
                </button>
              ) : null}
            </div>
          </div>
          {cloudError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
              {cloudError}
            </div>
          )}
        </div>
      )}

      {showSimpleYesterdayHint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs text-sky-950">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-4 w-4 text-sky-700 shrink-0" />
            <span>
              {yestHasPacPrefill ? (
                <>
                  Suivi à jour jusqu’au {fmtDateFr(latestEnteredIso)}.{' '}
                  <strong>Hier ({fmtDateFr(yestIso)})</strong> est déjà pré-rempli depuis MELCloud — il ne reste qu’à saisir EDF.
                </>
              ) : (
                <>
                  Suivi à jour jusqu’au {fmtDateFr(latestEnteredIso)} : vous pouvez passer à la saisie d’hier ({fmtDateFr(yestIso)}).
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChangeDate(yestIso)}
            className="rounded-lg bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800 transition-colors whitespace-nowrap shrink-0"
          >
            {yestHasPacPrefill ? `Compléter le ${fmtDateFr(yestIso)}` : `Aller au ${fmtDateFr(yestIso)}`}
          </button>
        </div>
      )}

      {autoPrefillNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-3 text-xs text-sky-950">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-700 shrink-0" />
            <span>{autoPrefillNotice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onChangeDate(yesterdayIso())}
              className="rounded-md bg-sky-700 px-2.5 py-1 font-semibold text-white hover:bg-sky-800 transition-colors"
            >
              Voir J-1
            </button>
            {onDismissAutoPrefillNotice && (
              <button
                type="button"
                onClick={onDismissAutoPrefillNotice}
                className="text-sky-700 hover:text-sky-950 font-medium underline"
              >
                Fermer
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {!readOnly && (
          <div className="lg:col-span-5 space-y-6">
          <form
            onSubmit={handleSaveBothSubmit}
            className="rounded-xl border border-slate-200 bg-white p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Saisie du jour
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  <span className="font-mono-num font-semibold text-sky-600">
                    {fmtDateFr(selectedDate)}
                  </span>
                  {' · '}
                  {isDirty
                    ? 'Modifications non sauvegardées'
                    : savedEntry
                    ? savedEntry.edf_kwh === null && savedEntry.edf_eur === null
                      ? 'Pré-rempli PAC · EDF à compléter'
                      : 'Journée complète enregistrée'
                    : 'Nouvelle journée'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onChangeDate(yestIso)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedDate === yestIso
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                  title="Aller à J-1 (hier)"
                >
                  Hier (J-1)
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDate(latestEnteredIso)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedDate === latestEnteredIso &&
                    selectedDate !== yestIso &&
                    selectedDate !== curTodayIso
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                  title="Aller au dernier jour saisi"
                >
                  Dernier saisi
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDate(curTodayIso)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedDate === curTodayIso
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Aujourd’hui
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDate(tomorrowIso)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedDate === tomorrowIso
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                  title="Voir les repères N-1 de demain (J+1)"
                >
                  Demain
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDate(afterTomorrowIso)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedDate === afterTomorrowIso
                      ? 'border-sky-300 bg-sky-50 text-sky-900 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                  title="Voir les repères N-1 d’après-demain (J+2)"
                >
                  Après-demain
                </button>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChangeDate(addDaysIso(selectedDate, -1))}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors shrink-0"
                aria-label="Jour précédent"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="relative flex-1">
                <Calendar className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(ev) => ev.target.value && onChangeDate(ev.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm font-mono-num font-medium text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/15"
                />
              </div>
              <button
                type="button"
                onClick={() => onChangeDate(addDaysIso(selectedDate, 1))}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors shrink-0"
                aria-label="Jour suivant"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {(onPrefillFromMelcloud || onPrefillFromEnedis) && (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {onPrefillFromMelcloud && (
                    <button
                      type="button"
                      disabled={prefilling}
                      onClick={() => void handlePrefillClick()}
                      className={`${
                        onPrefillFromEnedis ? '' : 'sm:col-span-2'
                      } w-full inline-flex items-center justify-center gap-2 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60 transition-colors`}
                    >
                      {prefilling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-sky-700" />
                      )}
                      {melcloudConnected
                        ? `MELCloud (${fmtShortDateFr(selectedDate)})`
                        : `Cockpit (${fmtShortDateFr(selectedDate)})`}
                    </button>
                  )}
                  {enedisConfigured && onPrefillFromEnedis ? (
                    <button
                      type="button"
                      disabled={prefillingEnedis}
                      onClick={() => void handlePrefillEnedisClick()}
                      className={`${
                        onPrefillFromMelcloud ? '' : 'sm:col-span-2'
                      } w-full inline-flex items-center justify-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 transition-colors`}
                    >
                      {prefillingEnedis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Zap className="h-3.5 w-3.5 text-amber-600" />
                      )}
                      Enedis kWh + € ({fmtShortDateFr(selectedDate)})
                    </button>
                  ) : onPrefillFromEnedis ? (
                    <button
                      type="button"
                      onClick={onGoToImport}
                      className={`${
                        onPrefillFromMelcloud ? '' : 'sm:col-span-2'
                      } w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors`}
                      title="Configurer votre PRM et jeton Enedis dans Excel & Réglages"
                    >
                      <Zap className="h-3.5 w-3.5 text-amber-600" />
                      Configurer Enedis
                    </button>
                  ) : null}
                </div>

                {prefillFeedback && (
                  <div
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-snug ${
                      prefillFeedback.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-300 bg-amber-50 text-amber-950'
                    }`}
                  >
                    {prefillFeedback.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    )}
                    <span className="flex-1">{prefillFeedback.message}</span>
                  </div>
                )}
              </div>
            )}

            {(() => {
              const curTodayIso = todayIso();
              return (
                <div className="mt-3 space-y-2">
                  <div className="grid grid-cols-7 gap-1.5">
                    {weekStrip.map((iso) => {
                      const isSelected = iso === selectedDate;
                      const entryItem = entries[iso];
                      const isComplete = Boolean(
                        entryItem && (entryItem.edf_kwh !== null || entryItem.edf_eur !== null)
                      );
                      const isFutureOrToday = iso >= curTodayIso;
                      const dotState: 'filled' | 'future' | 'missed' = isComplete
                        ? 'filled'
                        : isFutureOrToday
                        ? 'future'
                        : 'missed';

                      return (
                        <button
                          key={iso}
                          type="button"
                          aria-current={isSelected ? 'date' : undefined}
                          onClick={() => onChangeDate(iso)}
                          title={
                            dotState === 'filled'
                              ? 'Journée remplie'
                              : dotState === 'future'
                              ? 'À venir'
                              : 'Jour passé non rempli / oublié'
                          }
                          className={`flex flex-col items-center justify-center rounded-lg py-1.5 text-[11px] font-mono-num transition-all border ${
                            isSelected
                              ? 'week-strip-selected'
                              : isComplete
                              ? 'border-slate-200/80 bg-slate-100 text-slate-800 hover:bg-slate-200/80'
                              : dotState === 'missed'
                              ? 'border-red-200/70 bg-red-50/60 text-slate-700 hover:bg-red-100/70'
                              : 'border-transparent text-slate-400 hover:bg-slate-50 hover:text-slate-700'
                          }`}
                        >
                          <span>{fmtShortDateFr(iso)}</span>
                          <span
                            className={`mt-0.5 text-[9px] leading-none ${
                              isSelected
                                ? 'text-white drop-shadow-sm'
                                : dotState === 'filled'
                                ? 'text-emerald-500'
                                : dotState === 'future'
                                ? 'text-orange-500'
                                : 'text-red-500'
                            }`}
                          >
                            {isSelected ? '◆' : '●'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-semibold text-sky-600">
                      <span>◆</span> Sélectionné ({fmtShortDateFr(selectedDate)})
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="text-emerald-500">●</span> Rempli
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="text-red-500">●</span> Passé oublié
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="text-orange-500">●</span> À venir
                    </span>
                  </div>
                </div>
              );
            })()}

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5">
              {FIELDS.map((key) => {
                const isRemarque = key === 'remarque';
                return (
                  <div key={key} className={isRemarque ? 'sm:col-span-2' : ''}>
                    <label
                      htmlFor={`field-${key}`}
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      {LABELS[key]}
                    </label>
                    <input
                      id={`field-${key}`}
                      type="text"
                      inputMode={isRemarque ? 'text' : 'decimal'}
                      value={form[key]}
                      placeholder={
                        key === 'edf_eur' && estimatedEdfEur !== null
                          ? `Calculé : ${frNum(estimatedEdfEur, 2)} €`
                          : isRemarque
                          ? 'ex. cycles ECS : 2'
                          : '–'
                      }
                      onChange={(ev) =>
                        setForm((prev) => ({ ...prev, [key]: ev.target.value }))
                      }
                      className={`h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/15 ${
                        isRemarque ? '' : 'font-mono-num'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            {(formError || parsedEntry.error) && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{formError || parsedEntry.error}</span>
              </div>
            )}

            {savedNotice && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{savedNotice}</span>
              </div>
            )}

            <div className="mt-5 space-y-2.5 pt-4 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={savingBoth || writingExcel}
                  className={`inline-flex flex-1 min-w-[220px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap disabled:opacity-60 ${
                    needsSaveRed
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                  title="Enregistre en local (et Cloud si connecté) ainsi que dans votre fichier Suivi_PAC.xlsx"
                >
                  {savingBoth ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : needsSaveRed ? (
                    <Save className="h-4 w-4" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {savingBoth
                    ? 'Sauvegarde en cours…'
                    : isDirty
                    ? `Sauvegarder (${cloudActive ? 'Cloud' : 'Local'} + Excel)`
                    : saveStatus === 'local_only' || awaitingExcelForReveal
                    ? 'Sauvegarder aussi dans Excel'
                    : !savedEntry
                    ? `Sauvegarder (${cloudActive ? 'Cloud' : 'Local'} + Excel)`
                    : saveStatus === 'both'
                    ? 'Sauvegardé (App + Excel)'
                    : 'Sauvegardé'}
                </button>

                {isDirty && (
                  <button
                    type="button"
                    onClick={handleResetDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    title="Annuler les saisies non sauvegardées"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Annuler
                  </button>
                )}

                {entries[selectedDate] && !confirmDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                    Supprimer
                  </button>
                )}
                {entries[selectedDate] && confirmDelete && (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      Confirmer suppression
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveLocalOnly()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  title="Enregistre dans l’application (local + Cloud si activé)"
                >
                  <Save className="h-3.5 w-3.5 text-teal-700" />
                  Enregistrer ce jour
                </button>

                {fsSupported && onWriteToLinkedExcel && (
                  <button
                    type="button"
                    disabled={writingExcel}
                    onClick={() => void handleWriteExcelAction()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    title="Met à jour directement la feuille Journal de votre fichier Suivi_PAC.xlsx sans toucher aux formules ni aux graphiques"
                  >
                    {writingExcel ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderSync className="h-3.5 w-3.5" />
                    )}
                    {linkedExcelName
                      ? `Écrire dans ${linkedExcelName}`
                      : 'Écrire dans Suivi_PAC.xlsx'}
                  </button>
                )}
                {!fsSupported && onPatchExcelFile && (
                  <label
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0"
                    title="Sélectionnez votre Suivi_PAC.xlsx pour le mettre à jour en conservant toutes ses formules et graphiques"
                  >
                    {writingExcel ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderSync className="h-3.5 w-3.5" />
                    )}
                    Mettre à jour Suivi_PAC.xlsx
                    <input
                      type="file"
                      accept=".xlsx,.xlsm"
                      onChange={(ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = '';
                        if (file) void handlePatchExcelAction(file);
                      }}
                      className="hidden"
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={onExportExcel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                  Exporter copie Excel
                </button>
                <button
                  type="button"
                  onClick={onDownloadMobile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Smartphone className="h-3.5 w-3.5 text-slate-600" />
                  Page mobile
                </button>
              </div>
            </div>

            {(onWriteToLinkedExcel || onPatchExcelFile) && (
              <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs space-y-2">
                {fsSupported ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-600">
                        {linkedExcelName ? (
                          <>
                            Fichier lié : <strong className="text-slate-900">{linkedExcelName}</strong>
                          </>
                        ) : (
                          'Aucun fichier Suivi_PAC.xlsx lié pour le moment.'
                        )}
                      </span>
                      {onWriteToLinkedExcel && (
                        <button
                          type="button"
                          onClick={() => onWriteToLinkedExcel({ forcePick: true })}
                          className="font-medium text-teal-700 hover:underline"
                        >
                          {linkedExcelName ? 'Changer de fichier' : 'Choisir Suivi_PAC.xlsx'}
                        </button>
                      )}
                    </div>
                    {linkedExcelName && onToggleAutoWriteExcel && (
                      <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoWriteExcel}
                          onChange={(ev) => onToggleAutoWriteExcel(ev.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                        />
                        <span>Écrire aussi dans {linkedExcelName} lors de « Enregistrer ce jour »</span>
                      </label>
                    )}
                  </>
                ) : (
                  <p className="text-slate-600 leading-relaxed">
                    {isBrave ? (
                      <>
                        <strong>Brave</strong> désactive l’écriture directe sur disque par défaut. Activez{' '}
                        <code className="px-1 py-0.5 rounded bg-slate-200/70 font-mono-num text-[11px]">
                          brave://flags/#file-system-access-api
                        </code>{' '}
                        ou utilisez <strong>Edge</strong> / <strong>Chrome</strong>.
                      </>
                    ) : (
                      <>
                        L’écriture directe sur disque sans retéléchargement nécessite{' '}
                        <strong>Microsoft Edge</strong> ou <strong>Google Chrome</strong>.
                      </>
                    )}
                  </p>
                )}
              </div>
            )}

            <p className="mt-4 text-xs leading-relaxed text-slate-500">
              Champs facultatifs : COP affiché, EDF €, gaz, remarques. Si EDF € est vide, il est calculé avec le tarif base ({frNum(reference.params.pe, 4)} €/kWh TTC + {frNum(reference.params.abo, 2)} €/j).
            </p>
          </form>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 mb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <TrendingDown className="h-4 w-4 text-emerald-600 shrink-0" />
                  Gains jour par jour (€)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Économies quotidiennes (vert) et surcoûts (rouge). Cliquez sur une barre pour ouvrir la journée.
                </p>
              </div>
              <ChartZoomButton
                onClick={() => setZoomedChart('daily_gains')}
                title="Agrandir le diagramme des gains jour par jour"
              />
            </div>
            <DailyGainsBarChart
              model={model}
              selectedDate={selectedDate}
              onSelectDate={onChangeDate}
              compact
            />
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 mb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Thermometer className="h-4 w-4 text-sky-600 shrink-0" />
                  Performances par tranche de température
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  COP pondéré, coût €/j vs N-1, énergie kWh/j et gain selon la température extérieure réelle.
                </p>
              </div>
              <ChartZoomButton
                onClick={() => setZoomedChart('temp_bands')}
                title="Agrandir le graphique par tranches de température"
              />
            </div>
            <TempBandPerfChart model={model} compact />
          </section>
          </div>
        )}

        <div className={`${readOnly ? 'lg:col-span-12' : 'lg:col-span-7'} space-y-6`}>
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {hasEdf
                    ? `Verdict du ${fmtDateFr(selectedDate)}`
                    : daysFromToday === 0
                    ? `Aujourd’hui · ${fmtDateFr(selectedDate)}`
                    : daysFromToday === 1
                    ? `Demain (J+1) · ${fmtDateFr(selectedDate)}`
                    : daysFromToday === 2
                    ? `Après-demain (J+2) · ${fmtDateFr(selectedDate)}`
                    : daysFromToday > 2
                    ? `Jour futur (J+${daysFromToday}) · ${fmtDateFr(selectedDate)}`
                    : `Verdict du ${fmtDateFr(selectedDate)}`}
                </p>
                {isVerdictMasked ? (
                  <div className="mt-1 flex items-center gap-2 font-display text-lg font-semibold text-red-700">
                    <EyeOff className="h-5 w-5 shrink-0" />
                    <span>
                      {awaitingExcelForReveal && !isDirty
                        ? 'En attente de l’écriture dans Suivi_PAC.xlsx'
                        : 'Saisie en cours — Verdict masqué jusqu’à la sauvegarde'}
                    </span>
                  </div>
                ) : !hasEdf ? (
                  <h3 className="mt-1 font-display text-xl font-semibold text-slate-800">
                    {daysFromToday >= 0
                      ? dayHistRef.n1TotalEur !== null
                        ? `Conso N-1 du ${fmtDateFr(dayHistRef.n1Date)} : ${frNum(dayHistRef.n1TotalEur, 2)} €`
                        : 'Repères historiques à venir'
                      : readOnly
                      ? 'Aucune mesure EDF enregistrée pour cette date'
                      : 'Saisissez l’énergie EDF du jour'}
                  </h3>
                ) : computed?.verdict ? (
                  <div className={`mt-1 flex items-center gap-2 font-display text-xl font-bold ${verdictColor}`}>
                    <VerdictIcon className="h-5 w-5 shrink-0" />
                    <span>{computed.verdict}</span>
                  </div>
                ) : (
                  <div className="mt-1 font-display text-xl font-semibold text-slate-800">
                    Dépense EDF enregistrée ({frNum(computed?.depense, 2)} €)
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {readOnly && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onChangeDate(addDaysIso(selectedDate, -1))}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
                      aria-label="Jour précédent"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(ev) => ev.target.value && onChangeDate(ev.target.value)}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono-num font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onChangeDate(addDaysIso(selectedDate, 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
                      aria-label="Jour suivant"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeDate(curTodayIso)}
                      className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Aujourd’hui
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeDate(tomorrowIso)}
                      className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Demain
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeDate(afterTomorrowIso)}
                      className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Après-demain
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeDate(latestEnteredIso)}
                      className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Dernier saisi
                    </button>
                  </div>
                )}

                {!readOnly && !n1Available && (
                  <button
                    type="button"
                    onClick={onGoToImport}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    Importer Suivi_PAC.xlsx pour N-1
                  </button>
                )}
              </div>
            </div>

            {isVerdictMasked ? (
              <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-5 space-y-3">
                <p className="text-sm font-medium text-red-700">
                  {awaitingExcelForReveal && !isDirty
                    ? 'La journée est enregistrée dans l’application. Écrivez maintenant dans Suivi_PAC.xlsx pour actualiser votre fichier local.'
                    : 'Tant que vous modifiez cette journée, le Verdict du jour et les graphiques restent masqués pour éviter d’oublier de sauvegarder.'}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleResetDraft}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Annuler mes modifications
                    </button>
                  )}
                  {awaitingExcelForReveal && !isDirty && (
                    <button
                      type="button"
                      onClick={() => setAwaitingExcelForReveal(false)}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                    >
                      Afficher le Verdict (sans écrire Excel maintenant)
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {!hasEdf ? (
                  dayHistRef.n1TotalEur !== null ||
                  dayHistRef.computed.ref_mean !== null ||
                  dayHistRef.n1ElecKwh !== null ||
                  dayHistRef.n1GazKwh !== null ||
                  dayHistRef.n1Temp !== null ? (
                    <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
                      <div>
                        <div className="text-xs text-slate-500">
                          Dépense N-1 ({fmtShortDateFr(dayHistRef.n1Date)})
                        </div>
                        <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                          {dayHistRef.n1TotalEur !== null
                            ? `${frNum(dayHistRef.n1TotalEur, 2)} €`
                            : '–'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          {dayHistRef.n1TotalIsExact ? 'Réel N-1' : 'Réf. N-1'}
                          {dayHistRef.computed.ref_mean !== null
                            ? ` · moy. ${frNum(dayHistRef.computed.ref_mean, 2)} €`
                            : ''}
                        </div>
                      </div>

                      <div>
                        <div className="text-xs text-slate-500">
                          Élec N-1 ({fmtShortDateFr(dayHistRef.n1Date)})
                        </div>
                        <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                          {dayHistRef.n1ElecKwh !== null
                            ? `${frNum(dayHistRef.n1ElecKwh, 1)} kWh`
                            : dayHistRef.computed.elec_ref_kwh !== null
                            ? `${frNum(dayHistRef.computed.elec_ref_kwh, 1)} kWh`
                            : '–'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          {dayHistRef.n1ElecKwh !== null
                            ? dayHistRef.computed.elec_ref_kwh !== null
                              ? `moy. ±${Math.round(reference.params.fen)}j : ${frNum(dayHistRef.computed.elec_ref_kwh, 1)} kWh`
                              : 'Mesuré Enedis N-1'
                            : `Moy. ±${Math.round(reference.params.fen)}j (N-1/2/3)`}
                        </div>
                      </div>

                      <div>
                        <div className="text-xs text-slate-500">
                          Gaz N-1 ({fmtShortDateFr(dayHistRef.n1Date)})
                        </div>
                        <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                          {dayHistRef.n1GazKwh !== null
                            ? `${frNum(dayHistRef.n1GazKwh, 1)} kWh`
                            : '–'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          {dayHistRef.n1GazKwh !== null ? 'Chaudière gaz N-1' : 'Sans mesure gaz ce jour'}
                        </div>
                      </div>

                      <div>
                        <div className="text-xs text-slate-500">
                          Température ext. N-1
                        </div>
                        <div className="mt-0.5 text-base font-semibold font-mono-num text-slate-900">
                          {dayHistRef.n1Temp !== null
                            ? `${frNum(dayHistRef.n1Temp, 1)} °C`
                            : dayHistRef.computed.temp_ref !== null
                            ? `${frNum(dayHistRef.computed.temp_ref, 1)} °C`
                            : '–'}
                        </div>
                        {dayHistRef.computed.temp_ref !== null && (
                          <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                            habituel {frNum(dayHistRef.computed.temp_ref, 1)} °C
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="text-xs text-slate-500">
                          Cible PAC (-{Math.round(reference.params.obj_pct * 100)} %)
                        </div>
                        <div className="mt-0.5 text-base font-semibold font-mono-num text-emerald-700">
                          {dayHistRef.targetEur !== null
                            ? `${frNum(dayHistRef.targetEur, 2)} €`
                            : '–'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          Seuil pour tenir l’objectif
                        </div>
                      </div>

                      <div>
                        <div className="text-xs text-slate-500">Statut du jour</div>
                        <div className="mt-0.5 text-sm font-medium text-slate-900 truncate">
                          {verdictEntry &&
                          (verdictEntry.pac_conso !== null || verdictEntry.temp !== null)
                            ? [
                                verdictEntry.pac_conso !== null
                                  ? `PAC ${frNum(verdictEntry.pac_conso, 1)} kWh`
                                  : null,
                                verdictEntry.temp !== null
                                  ? `${frNum(verdictEntry.temp, 1)} °C`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : daysFromToday > 0
                            ? 'À venir · hors saisie'
                            : 'EDF non saisi'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {daysFromToday > 0
                            ? 'Comparatif basé sur N-1'
                            : 'Pré-remplissage ou saisie EDF'}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-4 text-sm text-slate-600 leading-relaxed">
                      Le diagnostic compare la dépense EDF du jour à l’an dernier et à la moyenne des années précédentes (gaz + élec, ±{Math.round(reference.params.fen)} jours), ainsi que le COP réel par rapport au seuil de rentabilité gaz ({frNum(model.kpi.cop_rentab, 2)}).
                    </p>
                  )
                ) : (
                  <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
                    <div>
                      <div className="text-xs text-slate-500">Dépense EDF</div>
                      <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                        {frNum(computed?.depense, 2)} €
                      </div>
                      {computed?.eco_n1 !== null && computed?.eco_n1 !== undefined ? (
                        <div
                          className={`mt-0.5 text-xs font-medium font-mono-num ${
                            computed.eco_n1 >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {frNum(-computed.eco_n1, 2, true)} € vs N-1
                        </div>
                      ) : prevComputed?.depense !== null &&
                        prevComputed?.depense !== undefined &&
                        computed?.depense !== null &&
                        computed?.depense !== undefined ? (
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          {frNum(computed.depense - prevComputed.depense, 2, true)} € vs veille
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">Réf. N-1 (gaz + élec)</div>
                      <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                        {computed?.ref_n1 !== null && computed?.ref_n1 !== undefined
                          ? `${frNum(computed.ref_n1, 2)} €`
                          : '–'}
                      </div>
                      {computed?.benef_n1 !== null && computed?.benef_n1 !== undefined && (
                        <div
                          className={`mt-0.5 text-xs font-medium font-mono-num ${
                            computed.benef_n1 >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {frNum(-computed.benef_n1 * 100, 0, true)} % vs N-1
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">COP réel</div>
                      <div
                        className={`mt-0.5 text-xl font-bold font-mono-num ${
                          computed?.cop === null || computed?.cop === undefined
                            ? 'text-slate-400'
                            : computed.cop >= reference.params.cop_cible
                            ? 'text-emerald-700'
                            : computed.cop >= model.kpi.cop_rentab
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {frNum(computed?.cop, 2)}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                        cible {frNum(reference.params.cop_cible, 2)} · gaz {frNum(model.kpi.cop_rentab, 2)}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">Élec hors PAC</div>
                      <div className="mt-0.5 text-base font-semibold font-mono-num text-slate-900">
                        {computed?.hors_pac !== null && computed?.hors_pac !== undefined
                          ? `${frNum(computed.hors_pac, 1)} kWh`
                          : '–'}
                      </div>
                      {computed?.elec_ref_kwh !== null && computed?.elec_ref_kwh !== undefined && (
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          réf. totale {frNum(computed.elec_ref_kwh, 1)} kWh
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">Température ext.</div>
                      <div className="mt-0.5 text-base font-semibold font-mono-num text-slate-900">
                        {verdictEntry?.temp !== null && verdictEntry?.temp !== undefined
                          ? `${frNum(verdictEntry.temp, 1)} °C`
                          : '–'}
                      </div>
                      {computed?.temp_ref !== null && computed?.temp_ref !== undefined && (
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          habituel {frNum(computed.temp_ref, 1)} °C
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">Remarque / ECS</div>
                      <div className="mt-0.5 text-sm font-medium text-slate-900 truncate">
                        {ecsCycles ? `Cycles ECS : ${ecsCycles}` : verdictEntry?.remarque || '–'}
                      </div>
                      {verdictEntry?.gaz_kwh !== null && verdictEntry?.gaz_kwh !== undefined && (
                        <div className="mt-0.5 text-xs text-slate-500 font-mono-num">
                          gaz {frNum(verdictEntry.gaz_kwh, 1)} kWh (non compté)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="mt-6 pt-6 border-t border-slate-100 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                  <div className="md:col-span-8">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="text-sm font-semibold text-slate-900">
                        {hasEdf
                          ? 'Aujourd’hui (EDF) vs références (€)'
                          : `Références historiques du ${fmtShortDateFr(selectedDate)} (€)`}
                      </h4>
                      <ChartZoomButton onClick={() => setZoomedChart('comparison')} />
                    </div>
                    <DayComparisonChart day={computed ?? dayHistRef.computed} model={model} />
                  </div>
                  <div className="md:col-span-4">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Objectif économies de l’année
                      </h4>
                      <ChartZoomButton onClick={() => setZoomedChart('gauge')} />
                    </div>
                    <AnnualSavingsGauge
                      value={model.kpi.eco_cumul}
                      target={model.kpi.obj_eur}
                      fallbackSpend={totalEdfSpend}
                    />
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-sky-600 shrink-0" />
                  Jours à venir · Historique N-1 (Aujourd’hui, Demain, Après-demain…)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Consommation constatée l’an dernier à la même date et budget cible (-{Math.round(reference.params.obj_pct * 100)} %). Cliquez sur une ligne pour l’afficher.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setUpcomingHorizon(3)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    upcomingHorizon === 3
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  3 jours (Auj. → J+2)
                </button>
                <button
                  type="button"
                  onClick={() => setUpcomingHorizon(7)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    upcomingHorizon === 7
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  7 jours (Auj. → J+6)
                </button>
              </div>
            </div>

            {!n1Available ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
                <span>
                  Importez votre fichier Suivi_PAC.xlsx pour voir la consommation N-1 d’aujourd’hui, demain et après-demain.
                </span>
                <button
                  type="button"
                  onClick={onGoToImport}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Importer Suivi_PAC.xlsx
                </button>
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 pr-3 whitespace-nowrap">Jour</th>
                      <th className="py-2 px-3 whitespace-nowrap text-right">Dépense N-1</th>
                      <th className="py-2 px-3 whitespace-nowrap text-right">Élec N-1</th>
                      <th className="py-2 px-3 whitespace-nowrap text-right">Gaz N-1</th>
                      <th className="py-2 px-3 whitespace-nowrap text-right">T° N-1</th>
                      <th className="py-2 pl-3 whitespace-nowrap text-right">Cible PAC</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {upcomingRows.map((row) => {
                      const isSel = row.iso === selectedDate;
                      const elecVal =
                        row.hist.n1ElecKwh ?? row.hist.computed.elec_ref_kwh;
                      const elecApprox =
                        row.hist.n1ElecKwh === null &&
                        row.hist.computed.elec_ref_kwh !== null;
                      const tempVal =
                        row.hist.n1Temp ?? row.hist.computed.temp_ref;
                      const tempApprox =
                        row.hist.n1Temp === null &&
                        row.hist.computed.temp_ref !== null;
                      const hasSavedEdf = Boolean(
                        row.entry &&
                          (row.entry.edf_kwh !== null || row.entry.edf_eur !== null)
                      );
                      const hasSavedPac = Boolean(
                        row.entry && row.entry.pac_conso !== null
                      );

                      return (
                        <tr
                          key={row.iso}
                          onClick={() => onChangeDate(row.iso)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-sky-50/80'
                              : 'hover:bg-slate-50/90'
                          }`}
                        >
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-semibold ${
                                  isSel ? 'text-sky-700' : 'text-slate-900'
                                }`}
                              >
                                {row.dayLabel}
                              </span>
                              <span className="font-mono-num text-slate-500">
                                {fmtShortDateFr(row.iso)}
                              </span>
                              {hasSavedEdf ? (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  EDF saisi
                                </span>
                              ) : hasSavedPac ? (
                                <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                  PAC {frNum(row.entry?.pac_conso, 1)} kWh
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num whitespace-nowrap">
                            <span className="font-semibold text-slate-900">
                              {row.hist.n1TotalEur !== null
                                ? `${frNum(row.hist.n1TotalEur, 2)} €`
                                : '–'}
                            </span>
                            {row.hist.computed.ref_mean !== null && (
                              <span className="ml-1.5 text-[10.5px] text-slate-400">
                                (moy. {frNum(row.hist.computed.ref_mean, 2)})
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                            {elecVal !== null
                              ? `${elecApprox ? '~' : ''}${frNum(elecVal, 1)} kWh`
                              : '–'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                            {row.hist.n1GazKwh !== null
                              ? `${frNum(row.hist.n1GazKwh, 1)} kWh`
                              : '–'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                            {tempVal !== null
                              ? `${tempApprox ? '~' : ''}${frNum(tempVal, 1)} °C`
                              : '–'}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono-num font-semibold text-emerald-700 whitespace-nowrap">
                            {row.hist.targetEur !== null
                              ? `${frNum(row.hist.targetEur, 2)} €`
                              : '–'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {(extraAnalysis || seasonEquivGaz.ready || tempProfile.ready) && (
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Thermometer className="h-4 w-4 text-teal-700 shrink-0" />
                    Extra — Extrapolation à température équivalente
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Comparatif à température réelle · montants TTC
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="extra-abo-ttc"
                    className="text-xs text-slate-500 whitespace-nowrap"
                  >
                    Abo fixe TTC :
                  </label>
                  {readOnly ? (
                    <span className="text-xs font-mono-num font-semibold text-slate-800">
                      {frNum(extraAboTtc, 2)} €/j
                    </span>
                  ) : (
                    <div className="relative w-24">
                      <input
                        id="extra-abo-ttc"
                        type="text"
                        inputMode="decimal"
                        value={aboTtcInput}
                        onChange={(ev) => {
                          const val = ev.target.value;
                          setAboTtcInput(val);
                          try {
                            localStorage.setItem('suivi_pac_extra_abo_ttc_v1', val);
                          } catch {
                            // ignore
                          }
                        }}
                        className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-2.5 pr-8 text-xs font-mono-num font-semibold text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-700/15"
                      />
                      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                        €/j
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {extraAnalysis && !extraAnalysis.ready && (
                <p className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-3 text-xs text-slate-500">
                  {extraAnalysis.reason}
                </p>
              )}

              {extraAnalysis && extraAnalysis.ready && (
                <>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-5">
                    <div>
                      <div className="text-xs text-slate-500">
                        Aujourd’hui à {frNum(extraAnalysis.tempToday, 1)} °C
                      </div>
                      <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                        {frNum(extraAnalysis.depenseToday, 2)} €
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600 font-mono-num">
                        abo {frNum(extraAnalysis.aboTtc, 2)} € + conso {frNum(extraAnalysis.varTodayEur, 2)} €
                      </div>
                      {extraAnalysis.effectiveKwhRate !== null && (
                        <div className="mt-0.5 text-[11px] text-slate-500 font-mono-num">
                          tarif constaté : {frNum(extraAnalysis.effectiveKwhRate, 4)} €/kWh TTC
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">
                        Journée à ~{frNum(extraAnalysis.histMatchedAvgTemp ?? extraAnalysis.tempToday, 1)} °C ({extraAnalysis.histMatchedSource || 'N-1'})
                      </div>
                      <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                        {extraAnalysis.histMatchedEur !== null
                          ? `${frNum(extraAnalysis.histMatchedEur, 2)} €`
                          : '–'}
                      </div>
                      {extraAnalysis.histMatchedEur !== null &&
                        extraAnalysis.histMatchedEur > 0 &&
                        extraAnalysis.depenseToday !== null && (() => {
                          const diff = extraAnalysis.depenseToday - extraAnalysis.histMatchedEur;
                          const pct = (diff / extraAnalysis.histMatchedEur) * 100;
                          return (
                            <div
                              className={`mt-0.5 text-xs font-medium font-mono-num ${
                                diff <= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {frNum(diff, 2, true)} € ({frNum(pct, 0, true)} %) à même T°
                            </div>
                          );
                        })()}
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {extraAnalysis.histMatchedLabel || 'Aucune journée comparable'}
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">
                        N-1 extrapolé à {frNum(extraAnalysis.tempToday, 1)} °C
                      </div>
                      <div className="mt-0.5 text-xl font-bold font-mono-num text-slate-900">
                        {extraAnalysis.n1AdjustedEur !== null
                          ? `${frNum(extraAnalysis.n1AdjustedEur, 2)} €`
                          : '–'}
                      </div>
                      {extraAnalysis.n1AdjustedEur !== null &&
                        extraAnalysis.n1AdjustedEur > 0 &&
                        extraAnalysis.depenseToday !== null && (() => {
                          const diff = extraAnalysis.depenseToday - extraAnalysis.n1AdjustedEur;
                          const pct = (diff / extraAnalysis.n1AdjustedEur) * 100;
                          return (
                            <div
                              className={`mt-0.5 text-xs font-medium font-mono-num ${
                                diff <= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {frNum(diff, 2, true)} € ({frNum(pct, 0, true)} %) vs extrapolé
                            </div>
                          );
                        })()}
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {extraAnalysis.extrapSourceLabel || 'Météo / réf. N-1 requises'}
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 pt-5 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Comparatif à {frNum(extraAnalysis.tempToday, 1)} °C (€ TTC)
                      </h4>
                      <ChartZoomButton onClick={() => setZoomedChart('extra')} />
                    </div>
                    <ExtraComparisonChart extra={extraAnalysis} />
                  </div>
                </>
              )}

              {seasonEquivGaz.ready && (
                <div
                  className={
                    extraAnalysis
                      ? 'mt-6 pt-5 border-t border-slate-100'
                      : 'mt-4'
                  }
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Depuis le {fmtDateFr(seasonEquivGaz.sinceIso)} — Réel PAC vs équivalent gaz à température équivalente
                      </h4>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Comparatif jour par jour selon la température réelle de chaque journée
                      </p>
                    </div>
                    <ChartZoomButton onClick={() => setZoomedChart('extra_season')} />
                  </div>

                  <div className="mb-4 grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg border border-slate-100 bg-slate-50/70 px-4 py-3">
                    <div>
                      <div className="text-xs text-slate-500">
                        Réel PAC ({seasonEquivGaz.daysCompared} j)
                      </div>
                      <div className="mt-0.5 text-lg font-bold font-mono-num text-slate-900">
                        {frNum(seasonEquivGaz.totalReelEur, 2)} €
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        T° moy. {frNum(seasonEquivGaz.avgTemp, 1)} °C
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">
                        Équivalent gaz (même T°)
                      </div>
                      <div className="mt-0.5 text-lg font-bold font-mono-num text-slate-900">
                        {frNum(seasonEquivGaz.totalGazEquivEur, 2)} €
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {seasonEquivGaz.daysCheaper}/{seasonEquivGaz.daysCompared} j moins chers qu’au gaz
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-slate-500">
                        Économie à météo égale
                      </div>
                      <div
                        className={`mt-0.5 text-lg font-bold font-mono-num ${
                          seasonEquivGaz.totalEcoEur >= 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {frNum(seasonEquivGaz.totalEcoEur, 2, true)} €
                      </div>
                      {seasonEquivGaz.totalEcoPct !== null && (
                        <div
                          className={`text-[11px] font-medium font-mono-num ${
                            seasonEquivGaz.totalEcoEur >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {frNum(-seasonEquivGaz.totalEcoPct * 100, 1, true)} % vs gaz à même T°
                        </div>
                      )}
                    </div>
                  </div>

                  <SeasonEquivGazChart analysis={seasonEquivGaz} />
                </div>
              )}

              {tempProfile.ready && (
                <div
                  className={
                    extraAnalysis || seasonEquivGaz.ready
                      ? 'mt-6 pt-5 border-t border-slate-100'
                      : 'mt-4'
                  }
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Profil de rentabilité selon la température (-15 °C → +20 °C)
                      </h4>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Recalculé à chaque nouvelle saisie ({tempProfile.pacSampleCount} j) · Réf. N-1 extrapolée
                      </p>
                    </div>
                    <ChartZoomButton onClick={() => setZoomedChart('extra_profile')} />
                  </div>

                  <div className="mb-4 grid grid-cols-1 md:grid-cols-12 gap-4 rounded-lg border border-slate-100 bg-slate-50/70 px-4 py-3">
                    <div className="min-w-0 md:col-span-4">
                      <div className="text-xs text-slate-500">Zone la plus gagnante (€/j)</div>
                      <div className="mt-0.5 text-lg font-bold font-mono-num text-emerald-700">
                        {tempProfile.bestEuroZone
                          ? `${tempProfile.bestEuroZone.minTemp} °C à ${tempProfile.bestEuroZone.maxTemp} °C`
                          : '–'}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {tempProfile.bestEuroZone
                          ? `pic à ${tempProfile.bestEuroZone.peakTemp} °C (${frNum(tempProfile.bestEuroZone.peakEcoEur, 2, true)} €/j)`
                          : ''}
                        {tempProfile.bestCopTemp
                          ? ` · meilleur COP ${frNum(tempProfile.bestCopTemp.cop, 1)} vers ${tempProfile.bestCopTemp.temp} °C`
                          : ''}
                      </div>
                    </div>

                    <div className="min-w-0 md:col-span-3">
                      <div className="text-xs text-slate-500">Seuil de bascule estimé</div>
                      <div className="mt-0.5 text-lg font-bold font-mono-num text-slate-900">
                        {tempProfile.breakEvenTemp !== null
                          ? `~${frNum(tempProfile.breakEvenTemp, 1)} °C`
                          : 'Toujours gagnant'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {tempProfile.breakEvenTemp !== null
                          ? 'En dessous, le gaz devient plus économique'
                          : 'PAC plus économique que le gaz jusqu’à -15 °C'}
                      </div>
                    </div>

                    <div className="min-w-0 md:col-span-5">
                      <div className="text-xs text-slate-500">Grand froid extrapolé</div>
                      <div className="mt-1 text-xs sm:text-sm font-bold font-mono-num text-slate-900 space-y-1.5">
                        {tempProfile.atMinus10 && (
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="whitespace-nowrap shrink-0">-10 °C :</span>
                            <span className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-right">
                              <span
                                className={`whitespace-nowrap ${
                                  tempProfile.atMinus10.ecoEur >= 0
                                    ? 'text-emerald-700'
                                    : 'text-red-700'
                                }`}
                              >
                                {frNum(tempProfile.atMinus10.ecoEur, 2, true)} €/j
                              </span>
                              {tempProfile.atMinus10.copEst !== null && (
                                <span className="whitespace-nowrap text-[11px] font-medium text-slate-500">
                                  (COP {frNum(tempProfile.atMinus10.copEst, 1)})
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                        {tempProfile.atMinus15 && (
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="whitespace-nowrap shrink-0">-15 °C :</span>
                            <span className="flex flex-wrap items-baseline justify-end gap-x-1.5 text-right">
                              <span
                                className={`whitespace-nowrap ${
                                  tempProfile.atMinus15.ecoEur >= 0
                                    ? 'text-emerald-700'
                                    : 'text-red-700'
                                }`}
                              >
                                {frNum(tempProfile.atMinus15.ecoEur, 2, true)} €/j
                              </span>
                              {tempProfile.atMinus15.copEst !== null && (
                                <span className="whitespace-nowrap text-[11px] font-medium text-slate-500">
                                  (COP {frNum(tempProfile.atMinus15.copEst, 1)})
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <TempProfileChart analysis={tempProfile} />
                </div>
              )}
            </section>
          )}
        </div>

        <ChartZoomModal
          open={zoomedChart !== null}
          onClose={() => setZoomedChart(null)}
          title={
            zoomedChart === 'comparison'
              ? hasEdf
                ? `Aujourd’hui (EDF) vs références (€) — ${fmtDateFr(selectedDate)}`
                : `Références historiques (€) — ${fmtDateFr(selectedDate)}`
              : zoomedChart === 'gauge'
              ? 'Objectif économies de l’année'
              : zoomedChart === 'extra' && extraAnalysis?.ready
              ? `Extra — Comparatif à ${frNum(extraAnalysis.tempToday, 1)} °C (€ TTC)`
              : zoomedChart === 'extra_season' && seasonEquivGaz.ready
              ? `Extra — Depuis le ${fmtDateFr(seasonEquivGaz.sinceIso)} vs équivalent gaz à T° égale`
              : zoomedChart === 'extra_profile' && tempProfile.ready
              ? 'Extra — Profil de rentabilité PAC vs Gaz (-15 °C → +20 °C)'
              : zoomedChart === 'daily_gains'
              ? 'Gains jour par jour (€)'
              : zoomedChart === 'temp_bands'
              ? 'Performances par tranche de température'
              : ''
          }
        >
          {zoomedChart === 'comparison' && (
            <DayComparisonChart day={computed ?? dayHistRef.computed} model={model} />
          )}
          {zoomedChart === 'gauge' && (
            <AnnualSavingsGauge
              value={model.kpi.eco_cumul}
              target={model.kpi.obj_eur}
              fallbackSpend={totalEdfSpend}
            />
          )}
          {zoomedChart === 'extra' && extraAnalysis?.ready && (
            <ExtraComparisonChart extra={extraAnalysis} />
          )}
          {zoomedChart === 'extra_season' && seasonEquivGaz.ready && (
            <SeasonEquivGazChart analysis={seasonEquivGaz} />
          )}
          {zoomedChart === 'extra_profile' && tempProfile.ready && (
            <TempProfileChart analysis={tempProfile} />
          )}
          {zoomedChart === 'daily_gains' && (
            <DailyGainsBarChart
              model={model}
              selectedDate={selectedDate}
              onSelectDate={(iso) => {
                onChangeDate(iso);
                setZoomedChart(null);
              }}
            />
          )}
          {zoomedChart === 'temp_bands' && <TempBandPerfChart model={model} />}
        </ChartZoomModal>
      </div>
    </div>
  );
}
