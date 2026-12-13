import { useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Eye,
  LayoutGrid,
  Link2,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';

interface ShareViewProps {
  melcloudConnected: boolean;
  staticMode: boolean;
  shareKey: string | null;
  onEnableLiveShare: () => Promise<string | null>;
  onRevokeLiveShare: () => Promise<void>;
  onPreviewMode: (mode: 'light' | 'full') => void;
}

function PureSvgQr({ value, label }: { value: string; label: string }) {
  const qrData = useMemo(() => {
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const size = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (qr.modules.get(y, x)) {
            cells.push({ x, y });
          }
        }
      }
      return { size, cells };
    } catch {
      return null;
    }
  }, [value]);

  if (!qrData) {
    return (
      <div className="w-44 h-44 flex items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
        QR indisponible
      </div>
    );
  }

  const quiet = 2;
  const total = qrData.size + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={label}
      className="w-44 h-44 rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
    >
      <rect width={total} height={total} fill="#FFFFFF" />
      {qrData.cells.map((c) => (
        <rect
          key={`${c.x}-${c.y}`}
          x={c.x + quiet}
          y={c.y + quiet}
          width={1}
          height={1}
          fill="#0F172A"
        />
      ))}
    </svg>
  );
}

const DEFAULT_CLOUD_PREVIEW_URL =
  'https://ais-pre-pviiaset27dv5gooyk4tzu-662634030082.europe-west2.run.app';

function getDefaultShareBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    const cleanPath = (window.location.pathname || '/')
      .replace(/\/index\.html$/i, '')
      .replace(/\/+$/, '');
    return `${window.location.origin}${cleanPath}`;
  }
  return DEFAULT_CLOUD_PREVIEW_URL;
}

export function ShareView({
  melcloudConnected,
  staticMode,
  shareKey,
  onEnableLiveShare,
  onRevokeLiveShare,
  onPreviewMode,
}: ShareViewProps) {
  const [baseOrigin, setBaseOrigin] = useState<string>(getDefaultShareBaseUrl);
  const [copiedId, setCopiedId] = useState<'light' | 'full' | null>(null);
  const [togglingShare, setTogglingShare] = useState(false);

  const cleanOrigin = baseOrigin.trim().replace(/\/+$/, '') || DEFAULT_CLOUD_PREVIEW_URL;

  const buildShareUrl = (mode: 'light' | 'full'): string => {
    const params = new URLSearchParams();
    params.set('share', mode);
    if (shareKey) {
      params.set('view', shareKey);
    }
    return `${cleanOrigin}/?${params.toString()}`;
  };

  const lightUrl = buildShareUrl('light');
  const fullUrl = buildShareUrl('full');

  const handleCopy = async (mode: 'light' | 'full', url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(mode);
      window.setTimeout(() => setCopiedId(null), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleToggleShare = async () => {
    setTogglingShare(true);
    try {
      if (shareKey) {
        await onRevokeLiveShare();
      } else {
        await onEnableLiveShare();
      }
    } finally {
      setTogglingShare(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Configuration du partage */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <QrCode className="w-5 h-5 text-sky-600 shrink-0" />
              Partage rapide &amp; QR Codes (pour votre femme)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Scannez l’un des deux QR codes depuis un smartphone pour ouvrir directement la version choisie en lecture seule.
            </p>
          </div>

          {!staticMode && (
            <button
              type="button"
              disabled={togglingShare}
              onClick={() => void handleToggleShare()}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                shareKey
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-sky-600 text-white hover:bg-sky-700'
              }`}
            >
              {togglingShare ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              {shareKey
                ? 'Partage temps réel actif (cliquer pour révoquer)'
                : melcloudConnected
                ? 'Activer partage en direct MELCloud (lecture seule)'
                : 'Activer lien partagé lecture seule'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-8">
            <label htmlFor="share-origin" className="block text-xs font-medium text-slate-700 mb-1.5">
              Adresse utilisée dans les QR codes (URL de l’application ou IP locale du PC)
            </label>
            <input
              id="share-origin"
              type="url"
              value={baseOrigin}
              onChange={(ev) => setBaseOrigin(ev.target.value)}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/15"
            />
          </div>
          <div className="lg:col-span-4 flex flex-wrap gap-2">
            {typeof window !== 'undefined' && (
              <button
                type="button"
                onClick={() => setBaseOrigin(getDefaultShareBaseUrl())}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                URL actuelle
              </button>
            )}
            <button
              type="button"
              onClick={() => setBaseOrigin(DEFAULT_CLOUD_PREVIEW_URL)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              URL Cloud
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs text-slate-600 space-y-1">
          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-sky-600" />
            Fonctionnement sécurisé du partage
          </div>
          <p className="leading-relaxed">
            {shareKey ? (
              <>
                <strong className="text-emerald-700">Lien lecture seule actif :</strong> le QR code inclut une clé temporaire qui autorise le téléphone à lire vos données en direct (températures, zones, ECS) sans jamais exposer vos identifiants MELCloud ni permettre la moindre modification.
              </>
            ) : (
              <>
                Par défaut, le QR code ouvre l’application sur l’appareil. Cliquez sur <strong>« Activer partage en direct »</strong> ci-dessus pour que votre femme voie directement vos vraies données MELCloud connectées sur ce serveur. Pour que ses économies N-1 s’affichent aussi sur son téléphone, activez la sync Google Firebase dans Réglages.
              </>
            )}
          </p>
        </div>
      </section>

      {/* Deux cartes QR côte à côte : Version Light & Version Complète */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Version Light */}
        <article className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <Smartphone className="w-4 h-4" />
                Recommandé smartphone
              </span>
              <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                Version Light
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Tableau de bord visuel uniquement
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Écran épuré sur une seule page : T° extérieure, températures et flammes actives de Z1, Z2 et Ballon ECS, consommation du jour (€) et cumul des économies N-1.
            </p>
          </div>

          <div className="flex justify-center py-2">
            <PureSvgQr value={lightUrl} label="QR Code Version Light Tableau de bord" />
          </div>

          <div className="space-y-2.5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-slate-600 break-all">
              {lightUrl}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('light', lightUrl)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
              >
                {copiedId === 'light' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === 'light' ? 'Lien copié' : 'Copier le lien Light'}
              </button>
              <button
                type="button"
                onClick={() => onPreviewMode('light')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                Aperçu
              </button>
            </div>
          </div>
        </article>

        {/* Version Complète */}
        <article className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700">
                <LayoutGrid className="w-4 h-4" />
                Tous les onglets
              </span>
              <span className="rounded bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                Version Complète
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Cockpit Ecodan + Suivi PAC complet
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Accès complet à tous les graphiques (Temps réel, Stats par zone, Scénarios, Miroir MELCloud, Suivi PAC N-1 et Journal), verrouillé en consultation seule.
            </p>
          </div>

          <div className="flex justify-center py-2">
            <PureSvgQr value={fullUrl} label="QR Code Version Complète" />
          </div>

          <div className="space-y-2.5">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-slate-600 break-all">
              {fullUrl}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy('full', fullUrl)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors"
              >
                {copiedId === 'full' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === 'full' ? 'Lien copié' : 'Copier le lien Complet'}
              </button>
              <button
                type="button"
                onClick={() => onPreviewMode('full')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                Aperçu
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
