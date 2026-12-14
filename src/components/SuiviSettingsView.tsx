import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Download,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Lock,
  FolderSync,
  Loader2,
  Cloud,
  CloudOff,
  LogOut,
  HardDrive,
  Zap,
  Eye,
  EyeOff,
  ExternalLink,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  DerivedTtcTariffInfo,
  EntriesMap,
  PacModel,
  Params,
  ReferenceData,
  YearN1,
} from '../types/pac.ts';
import { DEFAULT_YEAR_N1_LABELS, PARAM_DEFAULT } from '../data/initialData.ts';
import {
  downloadBlob,
  exportEntriesJson,
  exportExcelWorkbook,
  importExcelFile,
} from '../lib/excelSync.ts';
import {
  generateEncryptedMobileHtml,
  generateMobileHtml,
} from '../lib/mobilePublisher.ts';
import { addDaysIso, deriveRealTtcTariff, fmtDateFr, frNum, parseFrFloat, yesterdayIso } from '../lib/pacEngine.ts';
import { isFileSystemAccessSupported } from '../lib/excelInPlaceWriter.ts';
import {
  computeEdfTtcFromKwh,
  fetchEnedisDaily,
  isEnedisConfigured,
  type EnedisDailyPoint,
  type EnedisGatewayConfig,
} from '../lib/enedisSync.ts';

interface SuiviSettingsViewProps {
  entries: EntriesMap;
  reference: ReferenceData;
  model: PacModel;
  onImportExcel: (ref: ReferenceData, entries: EntriesMap, overwrite: boolean) => void;
  onImportJson: (entries: EntriesMap, overwrite: boolean) => void;
  onUpdateParams: (params: Params) => void;
  onUpdateYearN1: (yearN1: YearN1 | null) => void;
  onResetDefaultData: () => void;
  linkedExcelName?: string | null;
  writingExcel?: boolean;
  onWriteToLinkedExcel?: (opts?: { forcePick?: boolean }) => void;
  onPatchExcelFile?: (file: File) => void;
  onApplyEcodanBasePrice?: (rateTtc: number) => Promise<void>;
  ecodanBasePriceEur?: number;
  cloudUserEmail?: string | null;
  cloudConfigured?: boolean;
  cloudSyncing?: boolean;
  cloudError?: string | null;
  onConnectCloud?: () => Promise<void>;
  onDisconnectCloud?: () => Promise<void>;
  onPushLocalToCloud?: () => Promise<void>;
  enedisConfig?: EnedisGatewayConfig;
  cloudEnedisBackedUp?: boolean;
  onSaveEnedisConfig?: (cfg: EnedisGatewayConfig) => void;
  onDeleteEnedisCloud?: () => Promise<void>;
  onApplyEnedisPoints?: (
    points: EnedisDailyPoint[],
    options?: { overwriteExisting?: boolean }
  ) => Promise<number>;
}

export function SuiviSettingsView({
  entries,
  reference,
  model,
  onImportExcel,
  onImportJson,
  onUpdateParams,
  onUpdateYearN1,
  onResetDefaultData,
  linkedExcelName = null,
  writingExcel = false,
  onWriteToLinkedExcel,
  onPatchExcelFile,
  onApplyEcodanBasePrice,
  ecodanBasePriceEur,
  cloudUserEmail = null,
  cloudConfigured = false,
  cloudSyncing = false,
  cloudError = null,
  onConnectCloud,
  onDisconnectCloud,
  onPushLocalToCloud,
  enedisConfig,
  cloudEnedisBackedUp = false,
  onSaveEnedisConfig,
  onDeleteEnedisCloud,
  onApplyEnedisPoints,
}: SuiviSettingsViewProps) {
  const fsSupported = isFileSystemAccessSupported();
  const [overwriteImport, setOverwriteImport] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [mobilePassword, setMobilePassword] = useState('');

  const [enedisProvider, setEnedisProvider] = useState<'conso_api' | 'myelectricaldata'>(
    enedisConfig?.provider ?? 'conso_api'
  );
  const [enedisPrm, setEnedisPrm] = useState(enedisConfig?.prm ?? '');
  const [enedisToken, setEnedisToken] = useState(enedisConfig?.token ?? '');
  const [showEnedisToken, setShowEnedisToken] = useState(false);
  const [enedisFetching, setEnedisFetching] = useState(false);
  const [enedisApplying, setEnedisApplying] = useState(false);
  const [enedisError, setEnedisError] = useState<string | null>(null);
  const [enedisPoints, setEnedisPoints] = useState<EnedisDailyPoint[] | null>(null);

  React.useEffect(() => {
    if (enedisConfig) {
      setEnedisProvider(enedisConfig.provider);
      setEnedisPrm(enedisConfig.prm);
      setEnedisToken(enedisConfig.token);
    }
  }, [enedisConfig]);

  const [paramsDraft, setParamsDraft] = useState<Params>(() => ({ ...reference.params }));
  const [ynDraft, setYnDraft] = useState<{
    gaz: string[];
    elec: string[];
  }>(() => {
    const g = reference.year_n1?.gaz ?? Array(12).fill(null);
    const e = reference.year_n1?.elec ?? Array(12).fill(null);
    return {
      gaz: g.map((v) => (v !== null ? String(v).replace('.', ',') : '')),
      elec: e.map((v) => (v !== null ? String(v).replace('.', ',') : '')),
    };
  });

  React.useEffect(() => {
    setParamsDraft({ ...reference.params });
    const g = reference.year_n1?.gaz ?? Array(12).fill(null);
    const e = reference.year_n1?.elec ?? Array(12).fill(null);
    setYnDraft({
      gaz: g.map((v) => (v !== null ? String(v).replace('.', ',') : '')),
      elec: e.map((v) => (v !== null ? String(v).replace('.', ',') : '')),
    });
  }, [reference]);

  const derivedTtc: DerivedTtcTariffInfo = useMemo(
    () => deriveRealTtcTariff(entries, paramsDraft.abo || 0.96),
    [entries, paramsDraft.abo]
  );

  const notify = (type: 'ok' | 'err', text: string) => {
    setStatusMsg({ type, text });
    window.setTimeout(() => setStatusMsg(null), 5000);
  };

  const handleSaveEnedis = () => {
    const cleanCfg: EnedisGatewayConfig = {
      provider: enedisProvider,
      prm: enedisPrm.replace(/\s+/g, ''),
      token: enedisToken.trim(),
      lastSyncAt: enedisConfig?.lastSyncAt ?? null,
    };
    onSaveEnedisConfig?.(cleanCfg);
    if (isEnedisConfigured(cleanCfg)) {
      notify(
        'ok',
        cloudUserEmail
          ? 'Configuration Enedis enregistrée en local et chiffrée (AES-256-GCM) dans votre coffre Cloud.'
          : 'Configuration Enedis enregistrée dans ce navigateur.'
      );
    } else {
      notify('err', 'Indiquez un PRM à 14 chiffres et un jeton valide.');
    }
  };

  const handleTestEnedis = async () => {
    const cleanCfg: EnedisGatewayConfig = {
      provider: enedisProvider,
      prm: enedisPrm.replace(/\s+/g, ''),
      token: enedisToken.trim(),
      lastSyncAt: new Date().toISOString(),
    };
    onSaveEnedisConfig?.(cleanCfg);
    setEnedisError(null);
    setEnedisFetching(true);
    try {
      const endDate = yesterdayIso();
      const startDate = addDaysIso(endDate, -13);
      const res = await fetchEnedisDaily({
        provider: cleanCfg.provider,
        prm: cleanCfg.prm,
        token: cleanCfg.token,
        startDate,
        endDate,
      });
      setEnedisPoints(res.points);
      if (res.points.length === 0) {
        setEnedisError(
          `Passerelle connectée, mais aucune mesure quotidienne trouvée entre le ${fmtDateFr(startDate)} et le ${fmtDateFr(endDate)}.`
        );
      } else {
        notify(
          'ok',
          `${res.points.length} jour(s) récupérés depuis Enedis (${fmtDateFr(startDate)} → ${fmtDateFr(endDate)}).`
        );
      }
    } catch (err) {
      setEnedisError(err instanceof Error ? err.message : 'Erreur lors du test Enedis.');
    } finally {
      setEnedisFetching(false);
    }
  };

  const handleApplyEnedis = async (overwriteExisting: boolean) => {
    if (!enedisPoints || enedisPoints.length === 0 || !onApplyEnedisPoints) return;
    setEnedisApplying(true);
    try {
      const count = await onApplyEnedisPoints(enedisPoints, { overwriteExisting });
      notify(
        'ok',
        count > 0
          ? `${count} journée(s) mises à jour avec Enedis (kWh + € TTC calculés).`
          : 'Toutes ces journées avaient déjà des valeurs EDF renseignées.'
      );
    } finally {
      setEnedisApplying(false);
    }
  };

  const handleExcelUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const res = importExcelFile(buf, file.name);
      onImportExcel(res.reference, res.entries, overwriteImport);
      notify(
        'ok',
        `Fichier « ${file.name} » importé : ${res.importedCount} journées lues, ${
          Object.keys(res.reference.n1_total).length
        } jours Ref N-1, ${Object.keys(res.reference.enedis).length} jours Enedis.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Erreur lors de la lecture Excel.');
    }
  };

  const handleJsonUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as EntriesMap;
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Format JSON invalide.');
      }
      onImportJson(parsed, overwriteImport);
      notify('ok', `Fichier JSON importé (${Object.keys(parsed).length} journées).`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Erreur lors de la lecture JSON.');
    }
  };

  const handleSaveParams = (ev: React.FormEvent) => {
    ev.preventDefault();
    onUpdateParams(paramsDraft);

    const gazVals = ynDraft.gaz.map((s) => parseFrFloat(s));
    const elecVals = ynDraft.elec.map((s) => parseFrFloat(s));
    const anyBill = gazVals.some((x) => x !== null) || elecVals.some((x) => x !== null);
    if (anyBill) {
      onUpdateYearN1({
        labels: reference.year_n1?.labels ?? [...DEFAULT_YEAR_N1_LABELS],
        gaz: gazVals,
        elec: elecVals,
      });
    } else {
      onUpdateYearN1(null);
    }
    notify('ok', 'Paramètres et factures N-1 enregistrés.');
  };

  const handleApplyCalibratedRate = async () => {
    const rate = derivedTtc.kwhPriceTtc;
    const abo = derivedTtc.autoCalibratedBoth ? derivedTtc.aboDailyTtc : paramsDraft.abo;
    const nextParams = { ...paramsDraft, pe: rate, abo };
    setParamsDraft(nextParams);
    onUpdateParams(nextParams);
    if (onApplyEcodanBasePrice) {
      await onApplyEcodanBasePrice(rate);
    }
    notify(
      'ok',
      `Tarif réel (${rate.toFixed(4)} €/kWh + abo ${abo.toFixed(2)} €/j) appliqué au Suivi PAC et au Cockpit Ecodan.`
    );
  };

  const handleDownloadMobile = async (encrypted: boolean) => {
    if (encrypted && !mobilePassword) {
      notify('err', 'Définissez un mot de passe ci-dessous pour générer la version chiffrée.');
      return;
    }
    const bundle = encrypted
      ? await generateEncryptedMobileHtml(model, mobilePassword)
      : generateMobileHtml(model);
    downloadBlob(
      new Blob([bundle.html], { type: 'text/html;charset=utf-8' }),
      encrypted ? 'index_chiffre.html' : 'index.html'
    );
    downloadBlob(
      new Blob([bundle.dataJson], { type: 'application/json;charset=utf-8' }),
      'data.json'
    );
    notify(
      'ok',
      encrypted
        ? 'Fichiers chiffrés (AES-256-GCM) téléchargés : index_chiffre.html et data.json.'
        : 'Page mobile autonome téléchargée : index.html et data.json.'
    );
  };

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            statusMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Section 0 : Double mode Local + Cloud Firebase (optionnel) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              {cloudUserEmail ? (
                <Cloud className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <HardDrive className="h-4 w-4 text-teal-700 shrink-0" />
              )}
              Double sauvegarde : Local + Cloud Firebase (optionnel)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Vos saisies et votre fichier Excel fonctionnent toujours en local sans compte obligatoire. Connectez Google uniquement si vous souhaitez synchroniser automatiquement PC et téléphone.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cloudUserEmail ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Connecté : {cloudUserEmail}
                </span>
                {onPushLocalToCloud && (
                  <button
                    type="button"
                    disabled={cloudSyncing}
                    onClick={() => void onPushLocalToCloud()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {cloudSyncing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderSync className="h-3.5 w-3.5 text-teal-700" />
                    )}
                    Envoyer local → Cloud
                  </button>
                )}
                {onDisconnectCloud && (
                  <button
                    type="button"
                    onClick={() => void onDisconnectCloud()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Déconnecter Cloud
                  </button>
                )}
              </>
            ) : cloudConfigured && onConnectCloud ? (
              <button
                type="button"
                disabled={cloudSyncing}
                onClick={() => void onConnectCloud()}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {cloudSyncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cloud className="h-3.5 w-3.5" />
                )}
                Activer la sync Google Firebase
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-600">
                <CloudOff className="h-3.5 w-3.5" />
                Mode local actif
              </span>
            )}
          </div>
        </div>

        {cloudError && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{cloudError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
            <div className="font-semibold text-slate-900">1. Mode Local + Suivi_PAC.xlsx (actif par défaut)</div>
            <p className="text-slate-600 leading-relaxed">
              Zéro compte requis, fonctionne hors-ligne, vos formules et graphiques Excel sur PC restent la source maîtresse ({Object.keys(entries).length} jours chargés depuis le {model.kpi.hy0 ? '16/09' : 'début'}).
            </p>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-1">
            <div className="font-semibold text-slate-900">2. Sync Cloud Firebase (en complément)</div>
            <p className="text-slate-600 leading-relaxed">
              Synchronise vos saisies Suivi PAC et objectifs entre votre PC et le smartphone de votre femme. Utile si vous voulez consulter les économies N-1 depuis le téléphone sans exporter de fichier.
            </p>
          </div>
        </div>
      </section>

      {/* Section 1 : Excel & JSON */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              1. Fichier Excel local &amp; Données JSON
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {reference.excelFileName
                ? `Dernier Excel importé : ${reference.excelFileName} · ${Object.keys(reference.n1_total).length} jours Ref N-1`
                : 'Importez votre fichier Suivi_PAC.xlsx à jour pour charger Paramètres, Données (Enedis/Gaz/Météo), Ref N-1 et Journal.'}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={overwriteImport}
              onChange={(ev) => setOverwriteImport(ev.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            Écraser les valeurs existantes à l’import
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0">
            <Upload className="h-4 w-4" />
            Importer Suivi_PAC.xlsx
            <input
              type="file"
              accept=".xlsx,.xlsm"
              onChange={handleExcelUpload}
              className="hidden"
            />
          </label>

          {onWriteToLinkedExcel && fsSupported && (
            <button
              type="button"
              disabled={writingExcel}
              onClick={() => onWriteToLinkedExcel()}
              className="inline-flex items-center gap-2 rounded-lg border border-teal-700/30 bg-teal-50 px-4 py-2.5 text-sm font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {writingExcel ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FolderSync className="h-4 w-4" />
              )}
              {linkedExcelName
                ? `Écrire dans ${linkedExcelName}`
                : 'Lier & écrire dans Suivi_PAC.xlsx'}
            </button>
          )}

          {onPatchExcelFile && !fsSupported && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-teal-700/30 bg-teal-50 px-4 py-2.5 text-sm font-medium text-teal-800 hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0">
              <FolderSync className="h-4 w-4" />
              Mettre à jour Suivi_PAC.xlsx (copie)
              <input
                type="file"
                accept=".xlsx,.xlsm"
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  ev.target.value = '';
                  if (file) onPatchExcelFile(file);
                }}
                className="hidden"
              />
            </label>
          )}

          <button
            type="button"
            onClick={() => exportExcelWorkbook(model, entries)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            Télécharger copie Excel (.xlsx)
          </button>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0">
            <Upload className="h-4 w-4" />
            Importer donnees_pac.json
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleJsonUpload}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={() => exportEntriesJson(entries)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            Exporter donnees_pac.json
          </button>

          <button
            type="button"
            onClick={() => {
              onResetDefaultData();
              notify('ok', 'Données initiales (depuis le 16/09) restaurées.');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Réinitialiser
          </button>
        </div>
      </section>

      {/* Section 2 : Passerelle Enedis (Linky) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-600 shrink-0" />
              2. Passerelle Enedis Linky (récupération kWh + € TTC calculés)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Récupère automatiquement vos kWh quotidiens via un jeton Enedis stable (sans blocage anti-bot) et calcule la dépense TTC avec votre tarif ({frNum(paramsDraft.pe, 4)} €/kWh + {frNum(paramsDraft.abo, 2)} €/j).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href="https://conso.boris.sh/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              Obtenir un token (conso.boris.sh)
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://www.myelectricaldata.fr/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              MyElectricalData
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Passerelle Enedis
            </label>
            <select
              value={enedisProvider}
              onChange={(ev) =>
                setEnedisProvider(
                  ev.target.value === 'myelectricaldata' ? 'myelectricaldata' : 'conso_api'
                )
              }
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="conso_api">Conso API (conso.boris.sh)</option>
              <option value="myelectricaldata">MyElectricalData (myelectricaldata.fr)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Numéro PRM / PDL (14 chiffres)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={enedisPrm}
              onChange={(ev) => setEnedisPrm(ev.target.value)}
              placeholder="ex. 12345678901234"
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Jeton d’accès Enedis (Token)
            </label>
            <div className="relative">
              <input
                type={showEnedisToken ? 'text' : 'password'}
                value={enedisToken}
                onChange={(ev) => setEnedisToken(ev.target.value)}
                placeholder="Collez votre token"
                className="h-9 w-full rounded-lg border border-slate-200 pl-3 pr-9 text-sm font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowEnedisToken((s) => !s)}
                aria-label={showEnedisToken ? 'Masquer le jeton' : 'Afficher le jeton'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showEnedisToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSaveEnedis}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
          >
            {cloudUserEmail ? 'Enregistrer (local + Cloud chiffré)' : 'Enregistrer dans ce navigateur'}
          </button>
          <button
            type="button"
            disabled={enedisFetching}
            onClick={() => void handleTestEnedis()}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 transition-colors"
          >
            {enedisFetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Zap className="h-3.5 w-3.5" />
            )}
            Tester &amp; comparer (14 derniers jours)
          </button>
          {derivedTtc.sampleCount > 0 &&
            (Math.abs(paramsDraft.pe - derivedTtc.kwhPriceTtc) > 0.0002 ||
              (derivedTtc.autoCalibratedBoth &&
                Math.abs(paramsDraft.abo - derivedTtc.aboDailyTtc) > 0.01)) && (
              <button
                type="button"
                onClick={() => void handleApplyCalibratedRate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 transition-colors"
              >
                Appliquer le vrai tarif EDF ({derivedTtc.kwhPriceTtc.toFixed(4)} €/kWh
                {derivedTtc.autoCalibratedBoth ? ` + ${derivedTtc.aboDailyTtc.toFixed(2)} €/j` : ''})
              </button>
            )}
        </div>

        {cloudUserEmail ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              cloudEnedisBackedUp
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-slate-200 bg-slate-50/80 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 shrink-0 ${
                  cloudEnedisBackedUp ? 'text-emerald-700' : 'text-slate-500'
                }`}
              />
              <span>
                {cloudEnedisBackedUp
                  ? 'Coffre Cloud actif (AES-256-GCM) : jeton chiffré sur votre compte Google, restauré automatiquement même si vous videz le cache.'
                  : 'Connecté à Google : enregistrez votre PRM + jeton pour le sauvegarder chiffré (AES-256-GCM) dans votre coffre Cloud.'}
              </span>
            </div>
            {cloudEnedisBackedUp && onDeleteEnedisCloud && (
              <button
                type="button"
                onClick={() => void onDeleteEnedisCloud()}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300/70 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors"
              >
                <Trash2 className="h-3 w-3" />
                Effacer copie Cloud
              </button>
            )}
          </div>
        ) : (
          cloudConfigured && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs text-slate-600">
              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <span>
                Stocké localement dans ce navigateur. Connectez Google Firebase ci-dessus pour chiffrer (AES-256-GCM) et retrouver automatiquement ce jeton après vidage du cache.
              </span>
            </div>
          )
        )}

        {enedisError && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{enedisError}</span>
          </div>
        )}

        {enedisPoints && enedisPoints.length > 0 && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800">
                Vérification Enedis vs vos relevés EDF réels ({enedisPoints.length} jours)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={enedisApplying}
                  onClick={() => void handleApplyEnedis(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors"
                >
                  {enedisApplying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Compléter les jours manquants
                </button>
                <button
                  type="button"
                  disabled={enedisApplying}
                  onClick={() => void handleApplyEnedis(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                >
                  Mettre à jour tous les kWh + € estimés
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="py-2 px-3 text-left font-medium">Date</th>
                    <th className="py-2 px-3 text-right font-medium">Enedis (kWh)</th>
                    <th className="py-2 px-3 text-right font-medium">Saisi (kWh)</th>
                    <th className="py-2 px-3 text-right font-medium">€ calculé ({frNum(paramsDraft.pe, 4)})</th>
                    <th className="py-2 px-3 text-right font-medium">EDF réel (€)</th>
                    <th className="py-2 px-3 text-right font-medium">Écart (€)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...enedisPoints].reverse().map((pt) => {
                    const existing = entries[pt.date];
                    const calcEur = computeEdfTtcFromKwh(pt.kwh, paramsDraft.pe, paramsDraft.abo);
                    const realEur = existing?.edf_eur ?? null;
                    const diffEur = realEur !== null ? calcEur - realEur : null;
                    return (
                      <tr key={pt.date} className="hover:bg-slate-50/80">
                        <td className="py-1.5 px-3 font-mono-num text-slate-800">{fmtDateFr(pt.date)}</td>
                        <td className="py-1.5 px-3 text-right font-mono-num font-semibold text-slate-900">
                          {frNum(pt.kwh, 2)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-num text-slate-600">
                          {existing?.edf_kwh !== null && existing?.edf_kwh !== undefined
                            ? frNum(existing.edf_kwh, 2)
                            : '–'}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-num font-semibold text-teal-700">
                          {frNum(calcEur, 2)} €
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-num text-slate-700">
                          {realEur !== null ? `${frNum(realEur, 2)} €` : 'manquant'}
                        </td>
                        <td
                          className={`py-1.5 px-3 text-right font-mono-num font-semibold ${
                            diffEur === null
                              ? 'text-slate-400'
                              : Math.abs(diffEur) <= 0.03
                              ? 'text-emerald-600'
                              : 'text-amber-600'
                          }`}
                        >
                          {diffEur === null
                            ? '–'
                            : `${diffEur >= 0 ? '+' : ''}${frNum(diffEur, 2)} €`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Section 3 : Paramètres & Calibration Tarif TTC */}
      <form
        onSubmit={handleSaveParams}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              3. Paramètres de calcul, Tarif Base TTC réel &amp; Référence N-1
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              COP seuil rentabilité gaz actuel :{' '}
              <span className="font-mono-num font-semibold text-slate-800">
                {frNum(paramsDraft.pe / (paramsDraft.pg / paramsDraft.rend), 2)}
              </span>{' '}
              · suivi PAC depuis le {paramsDraft.start}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setParamsDraft({ ...PARAM_DEFAULT })}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
          >
            Valeurs par défaut
          </button>
        </div>

        {derivedTtc.sampleCount > 0 && (
          <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-teal-950">
                Tarif Base TTC déduit de vos relevés EDF :{' '}
                <span className="font-mono-num text-sm font-bold text-teal-800">
                  {derivedTtc.kwhPriceTtc.toFixed(4)} €/kWh TTC
                </span>
                {derivedTtc.autoCalibratedBoth && (
                  <>
                    {' '}
                    + abonnement{' '}
                    <span className="font-mono-num text-sm font-bold text-teal-800">
                      {derivedTtc.aboDailyTtc.toFixed(2)} €/j TTC
                    </span>
                  </>
                )}
              </div>
              <p className="text-teal-900/90">
                {derivedTtc.autoCalibratedBoth
                  ? `Détecté automatiquement par régression sur vos relevés EDF récents (sans dépendre d'un ancien paramètre d'abonnement).`
                  : `Calculé sur ${derivedTtc.sampleCount} journées EDF réelles en déduisant l’abonnement fixe de ${derivedTtc.aboDailyTtc.toFixed(2)} €/j TTC.`}
                {ecodanBasePriceEur !== undefined && (
                  <> Cockpit Ecodan actuellement réglé à <strong className="font-mono-num">{ecodanBasePriceEur.toFixed(4)} €/kWh</strong>.</>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleApplyCalibratedRate()}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
            >
              Appliquer {derivedTtc.kwhPriceTtc.toFixed(4)} €/kWh
              {derivedTtc.autoCalibratedBoth ? ` + ${derivedTtc.aboDailyTtc.toFixed(2)} €/j` : ''} partout
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {(
            [
              ['pe', 'Prix électricité TTC (€/kWh)', 0.0001],
              ['abo', 'Abonnement élec TTC (€/j)', 0.01],
              ['pg', 'Prix gaz (€/kWh)', 0.0001],
              ['abg', 'Abonnement gaz (€/j)', 0.01],
              ['rend', 'Rendement chaudière gaz', 0.05],
              ['fen', 'Fenêtre référence (± jours)', 1],
              ['tol', 'Tolérance moyenne (0.10 = 10%)', 0.01],
              ['cop_cible', 'COP cible', 0.05],
              ['cop_plancher', 'COP plancher', 0.1],
              ['obj_eur', 'Objectif économies (€)', 10],
              ['obj_pct', 'Objectif bénéfice (0.35 = 35%)', 0.01],
            ] as const
          ).map(([key, label, step]) => (
            <div key={key}>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {label}
              </label>
              <input
                type="number"
                step={step}
                value={paramsDraft[key]}
                onChange={(ev) => {
                  const val = Number(ev.target.value);
                  if (Number.isFinite(val)) {
                    setParamsDraft((prev) => ({ ...prev, [key]: val }));
                  }
                }}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          ))}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Date de mise en route
            </label>
            <input
              type="date"
              value={paramsDraft.start}
              onChange={(ev) =>
                setParamsDraft((prev) => ({ ...prev, start: ev.target.value }))
              }
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="pt-5 border-t border-slate-100">
          <h3 className="text-xs font-semibold text-slate-700 mb-3">
            Factures mensuelles N-1 (octobre → septembre, € TTC) — alimente le graphique 4 et le repli N-1
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 text-left font-medium">Mois</th>
                  {DEFAULT_YEAR_N1_LABELS.map((lab) => (
                    <th key={lab} className="px-1.5 py-2 text-center font-medium">
                      {lab}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2 pr-3 font-medium text-slate-700 whitespace-nowrap">
                    Gaz N-1 (€)
                  </td>
                  {ynDraft.gaz.map((v, i) => (
                    <td key={i} className="px-1 py-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={v}
                        placeholder="–"
                        onChange={(ev) => {
                          const next = [...ynDraft.gaz];
                          next[i] = ev.target.value;
                          setYnDraft((prev) => ({ ...prev, gaz: next }));
                        }}
                        className="h-8 w-16 rounded border border-slate-200 px-1.5 text-right font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
                      />
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2 pr-3 font-medium text-slate-700 whitespace-nowrap">
                    Élec N-1 (€)
                  </td>
                  {ynDraft.elec.map((v, i) => (
                    <td key={i} className="px-1 py-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={v}
                        placeholder="–"
                        onChange={(ev) => {
                          const next = [...ynDraft.elec];
                          next[i] = ev.target.value;
                          setYnDraft((prev) => ({ ...prev, elec: next }));
                        }}
                        className="h-8 w-16 rounded border border-slate-200 px-1.5 text-right font-mono-num text-slate-900 focus:border-teal-700 focus:outline-none"
                      />
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            Appliquer les paramètres
          </button>
        </div>
      </form>

      {/* Section 4 : Export page mobile hors-ligne */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="pb-4 border-b border-slate-100">
          <h2 className="font-display text-base font-semibold text-slate-900">
            4. Page mobile hors-ligne (export HTML autonome)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Télécharge une copie statique autonome (en clair ou chiffrée AES-256-GCM) pour consultation sans réseau.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleDownloadMobile(false)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Smartphone className="h-4 w-4 text-teal-700" />
            Télécharger page mobile (en clair)
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadMobile(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Lock className="h-4 w-4 text-slate-700" />
            Télécharger version chiffrée
          </button>
        </div>

        <div className="mt-4 max-w-md">
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Mot de passe de chiffrement (pour la version chiffrée uniquement)
          </label>
          <input
            type="password"
            value={mobilePassword}
            placeholder="Phrase secrète pour déverrouiller sur mobile"
            onChange={(ev) => setMobilePassword(ev.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
      </section>
    </div>
  );
}
