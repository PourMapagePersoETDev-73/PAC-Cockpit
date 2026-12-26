import { useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  RefreshCw,
  X,
} from 'lucide-react';
import type { UpdateCheckResult } from '../shared/types.ts';

interface UpdateModalProps {
  open: boolean;
  onClose: () => void;
  appVersion: string;
  versionDate?: string;
  staticMode?: boolean;
  onSyncData: () => Promise<void>;
}

const GITHUB_REPO_STORAGE_KEY = 'ecodan_github_repo';
const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]{1,64}\/[a-zA-Z0-9_.-]{1,64}$/;

function detectGithubPagesRepo(): string {
  try {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.github.io')) {
      const owner = host.split('.')[0];
      const repo = window.location.pathname.split('/').filter(Boolean)[0];
      if (owner && repo) {
        const candidate = `${owner}/${repo}`;
        if (REPO_SLUG_REGEX.test(candidate)) return candidate;
      }
    }
  } catch {
    // ignore
  }
  return '';
}

function compareSemverClient(a: string, b: string): number {
  const pa = a.replace(/^[vV]/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^[vV]/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function formatDisplayVerClient(rawVer: string): string {
  const clean = rawVer.replace(/^[vV]/, '').trim();
  const parts = clean.split('.');
  if (parts.length >= 2 && parts[2] === '0') return `V${parts[0]}.${parts[1]}`;
  return `V${clean}`;
}

export function UpdateModal({
  open,
  onClose,
  appVersion,
  versionDate,
  staticMode = false,
  onSyncData,
}: UpdateModalProps) {
  const [repoSlug, setRepoSlug] = useState<string>(() => {
    try {
      return window.localStorage.getItem(GITHUB_REPO_STORAGE_KEY) || detectGithubPagesRepo();
    } catch {
      return detectGithubPagesRepo();
    }
  });
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [applyFeedback, setApplyFeedback] = useState<string | null>(null);

  const checkDirectGithub = async (slug: string): Promise<UpdateCheckResult> => {
    if (!slug) {
      return {
        currentVersion: appVersion,
        latestVersion: appVersion,
        updateAvailable: false,
        canApplyGitPull: false,
        status: 'no_repo_configured',
        message: `Version actuelle ${appVersion}. Indiquez votre dépôt GitHub (utilisateur/depot).`,
        checkedAt: new Date().toISOString(),
      };
    }
    if (!REPO_SLUG_REGEX.test(slug)) {
      return {
        currentVersion: appVersion,
        latestVersion: null,
        updateAvailable: false,
        canApplyGitPull: false,
        status: 'error',
        message: 'Format invalide. Utilisez le format utilisateur/depot.',
        checkedAt: new Date().toISOString(),
      };
    }
    let remoteVer: string | null = null;
    let releaseUrl = `https://github.com/${slug}`;
    try {
      const relRes = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (relRes.ok) {
        const rel = (await relRes.json()) as { tag_name?: string; html_url?: string };
        if (rel.tag_name) remoteVer = rel.tag_name;
        if (rel.html_url) releaseUrl = rel.html_url;
      }
    } catch {
      // ignore
    }
    if (!remoteVer) {
      for (const branch of ['main', 'master']) {
        try {
          const pkgRes = await fetch(
            `https://raw.githubusercontent.com/${slug}/${branch}/package.json`
          );
          if (pkgRes.ok) {
            const pkg = (await pkgRes.json()) as { version?: string };
            if (pkg.version) {
              remoteVer = pkg.version;
              break;
            }
          }
        } catch {
          // ignore
        }
      }
    }
    if (!remoteVer) {
      return {
        currentVersion: appVersion,
        latestVersion: null,
        updateAvailable: false,
        canApplyGitPull: false,
        repoSlug: slug,
        releaseUrl,
        status: 'error',
        message: `Impossible de lire la version sur GitHub (${slug}). Vérifiez que le dépôt est public.`,
        checkedAt: new Date().toISOString(),
      };
    }
    const displayRemote = formatDisplayVerClient(remoteVer);
    const isNewer = compareSemverClient(remoteVer, appVersion) > 0;
    return {
      currentVersion: appVersion,
      latestVersion: displayRemote,
      updateAvailable: isNewer,
      canApplyGitPull: false,
      repoSlug: slug,
      releaseUrl,
      status: isNewer ? 'update_available' : 'up_to_date',
      message: isNewer
        ? `Nouvelle version ${displayRemote} disponible sur GitHub !`
        : `Votre application (${appVersion}) est à jour.`,
      checkedAt: new Date().toISOString(),
    };
  };

  const runCheck = async (customRepo?: string) => {
    const slug = (customRepo ?? repoSlug).trim();
    if (slug) {
      try {
        window.localStorage.setItem(GITHUB_REPO_STORAGE_KEY, slug);
      } catch {
        // ignore
      }
    }

    setChecking(true);
    setApplyFeedback(null);
    try {
      await onSyncData();
      if (staticMode) {
        setResult(await checkDirectGithub(slug));
        return;
      }
      const res = await fetch('/api/system/check-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoSlug: slug }),
      });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!res.ok || !ct.includes('json')) {
        setResult(await checkDirectGithub(slug));
        return;
      }
      const json = (await res.json()) as UpdateCheckResult;
      if (json.repoSlug && !slug) {
        setRepoSlug(json.repoSlug);
      }
      setResult(json);
    } catch {
      setResult(await checkDirectGithub(slug));
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (open) {
      void runCheck();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleApplyGitPull = async () => {
    setApplying(true);
    setApplyFeedback(null);
    try {
      const res = await fetch('/api/system/apply-update', { method: 'POST' });
      const json = (await res.json()) as { ok?: boolean; message?: string };
      setApplyFeedback(
        json.message ??
          (res.ok ? 'Mise à jour appliquée.' : 'Échec de mise à jour.')
      );
      if (res.ok) {
        void runCheck();
      }
    } catch (err) {
      setApplyFeedback(
        err instanceof Error ? err.message : 'Erreur lors du git pull.'
      );
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ArrowDownCircle className="w-5 h-5 text-sky-600" />
            <div>
              <h2
                id="update-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                Mise à jour · PAC Cockpit {appVersion}
              </h2>
              <p className="text-xs text-slate-500">
                Synchronisation et suivi de version GitHub
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Current version + Changelog */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                Version installée : {appVersion}
                {versionDate ? ` · ${versionDate}` : ''}
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                Lecture seule active
              </span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Réunit le Cockpit Ecodan, le Suivi PAC &amp; Économies N-1 (Tarif Base calibré et Excel local), le Miroir MELCloud Home et le partage QR Code (Light &amp; Complet).
            </p>
          </div>

          {/* GitHub Repository Config */}
          <div className="space-y-1.5">
            <label
              htmlFor="github-repo-input"
              className="block font-medium text-slate-700"
            >
              Dépôt GitHub (format <span className="font-mono">utilisateur/ecodan-cockpit</span>)
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <GitBranch className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="github-repo-input"
                  type="text"
                  value={repoSlug}
                  onChange={(e) => setRepoSlug(e.target.value)}
                  placeholder="ex: moncompte/ecodan-cockpit"
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-sky-600"
                />
              </div>
              <button
                type="button"
                disabled={checking}
                onClick={() => void runCheck()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap theme-nav-active"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`}
                />
                <span>{checking ? 'Vérification…' : 'Vérifier MàJ'}</span>
              </button>
            </div>
          </div>

          {/* Result Status */}
          {result && (
            <div
              className={`rounded-lg border p-3.5 space-y-2 ${
                result.status === 'update_available'
                  ? 'bg-sky-50 border-sky-200 text-sky-900'
                  : result.status === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <div className="space-y-1 flex-1">
                  <div className="font-semibold">{result.message}</div>
                  {result.latestVersion && (
                    <div className="font-mono text-[11px]">
                      Dernière version distante : {result.latestVersion}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {result.canApplyGitPull && result.updateAvailable && (
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => void handleApplyGitPull()}
                    className="px-3 py-1.5 rounded-md bg-sky-600 text-white font-semibold hover:bg-sky-700 disabled:opacity-60"
                  >
                    {applying
                      ? 'Application en cours…'
                      : 'Installer la MàJ (git pull)'}
                  </button>
                )}

                {result.releaseUrl && (
                  <a
                    href={result.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50"
                  >
                    <span>Voir sur GitHub</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}

          {applyFeedback && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
              {applyFeedback}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
