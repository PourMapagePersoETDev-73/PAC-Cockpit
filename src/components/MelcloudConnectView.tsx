import { useState } from 'react';
import { Check, Copy, Link2, Loader2, Lock, ShieldCheck, Trash2, Unplug, Zap } from 'lucide-react';
import type { EcodanState } from '../shared/types.ts';

interface MelcloudConnectViewProps {
  state: EcodanState;
  staticMode?: boolean;
  onConnect: (payload: {
    platform: 'melcloud_home' | 'melcloud_classic';
    username?: string;
    password?: string;
    homeSessionToken?: string;
    rememberQuickConnect?: boolean;
  }) => Promise<void>;
  onDisconnect: () => Promise<void>;
  hasQuickVault?: boolean;
  onClearQuickVault?: () => Promise<void>;
  connecting: boolean;
  errorMessage: string | null;
}

const ESPHOME_SNIPPET = `# Pont local direct CN105 (sans latence cloud MELCloud)
esphome:
  name: ecodan-zubadan

uart:
  id: hp_uart
  tx_pin: GPIO17
  rx_pin: GPIO16
  baud_rate: 2400
  parity: EVEN

# Compatible FTC6 / FTC7 — lecture locale départ/retour/COP/ECS
external_components:
  - source: github://gekkekoe/esphome-ecodan-hp`;

export function MelcloudConnectView({
  state,
  staticMode = false,
  onConnect,
  onDisconnect,
  hasQuickVault = false,
  onClearQuickVault,
  connecting,
  errorMessage,
}: MelcloudConnectViewProps) {
  const [tab, setTab] = useState<'melcloud_home' | 'melcloud_classic' | 'local'>('melcloud_home');
  const [homeEmail, setHomeEmail] = useState('');
  const [homePassword, setHomePassword] = useState('');
  const [homeToken, setHomeToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberQuick, setRememberQuick] = useState(true);
  const [copiedYaml, setCopiedYaml] = useState(false);

  const isLiveCloud = state.connection.source !== 'simulation';

  const handleSubmitHomeCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConnect({
      platform: 'melcloud_home',
      username: homeEmail,
      password: homePassword,
      rememberQuickConnect: rememberQuick,
    });
  };

  const handleSubmitHomeToken = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConnect({
      platform: 'melcloud_home',
      homeSessionToken: homeToken,
    });
  };

  const handleSubmitClassic = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConnect({
      platform: 'melcloud_classic',
      username,
      password,
      rememberQuickConnect: rememberQuick,
    });
  };

  const handleCopyYaml = async () => {
    await navigator.clipboard.writeText(ESPHOME_SNIPPET);
    setCopiedYaml(true);
    setTimeout(() => setCopiedYaml(false), 2000);
  };

  return (
    <div className="space-y-6">
      {staticMode && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 leading-relaxed">
          <strong>Serveur relais momentanément indisponible (ou hébergement statique) :</strong> l’interface fonctionne actuellement sur la simulation locale. Si le serveur vient de redémarrer, cliquez sur <strong>Actualiser</strong> ou lancez directement la connexion ci-dessous pour rétablir la liaison MELCloud Home.
        </div>
      )}

      {/* Current Connection Status + Security Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">Source de télémétrie active</div>
            <div className="text-base font-semibold text-slate-900 mt-0.5">
              {state.connection.accountLabel}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
              ID : {state.connection.deviceId} · {state.connection.wifiAdapter} · Synchro :{' '}
              {new Date(state.connection.lastSyncAt).toLocaleTimeString('fr-FR')}
            </div>
            {state.connection.lastError && (
              <p className="text-xs text-red-600 mt-1.5">{state.connection.lastError}</p>
            )}
          </div>
          {isLiveCloud && (
            <button
              type="button"
              onClick={onDisconnect}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Unplug className="w-3.5 h-3.5" />
              Déconnecter MELCloud
            </button>
          )}
        </div>

        {/* Security & Read-Only Architecture Guarantees */}
        <div className="border-t border-slate-100 pt-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-900">Mode Lecture Seule Verrouillé</div>
              <p className="mt-0.5 leading-relaxed">
                Le serveur bloque toutes les requêtes d’écriture vers votre PAC. Seule la lecture des capteurs est active.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-900">Connexion rapide chiffrée (optionnelle)</div>
              <p className="mt-0.5 leading-relaxed">
                Par défaut rien n’est enregistré. Si vous activez la connexion rapide, vos identifiants sont chiffrés localement (AES-256-GCM, clé non extractible) sur cet appareil uniquement.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Link2 className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-900">Session Isolée en RAM</div>
              <p className="mt-0.5 leading-relaxed">
                Chaque session est protégée par un jeton aléatoire 256 bits propre à votre onglet et expire automatiquement.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Platform Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Connecter votre pompe à chaleur (Lecture seule)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Connectez votre compte MELCloud Home avec vos identifiants habituels pour lire les données réelles de votre Zubadan.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('melcloud_home')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'melcloud_home' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              MELCloud Home
            </button>
            <button
              type="button"
              onClick={() => setTab('melcloud_classic')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'melcloud_classic' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              MELCloud Classic
            </button>
            <button
              type="button"
              onClick={() => setTab('local')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'local' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pont local CN105
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMessage}
          </div>
        )}

        {connecting && (
          <div className="p-3.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-950 flex items-center gap-3">
            <Loader2 className="w-4 h-4 text-sky-600 animate-spin shrink-0" />
            <span className="font-medium">
              Authentification et synchronisation MELCloud en cours… Ne fermez pas la page.
            </span>
          </div>
        )}

        {tab === 'melcloud_home' && (
          <div className="space-y-6">
            <form onSubmit={handleSubmitHomeCredentials} className="max-w-md space-y-4">
              <div>
                <label htmlFor="home-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email compte MELCloud Home
                </label>
                <input
                  id="home-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={homeEmail}
                  onChange={(e) => setHomeEmail(e.target.value)}
                  placeholder="nom@domaine.fr"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <div>
                <label htmlFor="home-pass" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Mot de passe MELCloud Home
                </label>
                <input
                  id="home-pass"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={homePassword}
                  onChange={(e) => setHomePassword(e.target.value)}
                  placeholder="Votre mot de passe habituel"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              {hasQuickVault && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Zap className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    Connexion directe en 1 clic active sur le bouton bleu du haut.
                  </span>
                  {onClearQuickVault && (
                    <button
                      type="button"
                      onClick={() => void onClearQuickVault()}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                      Oublier
                    </button>
                  )}
                </div>
              )}
              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberQuick}
                  onChange={(e) => setRememberQuick(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                />
                <span>
                  Activer la <strong>connexion rapide en 1 clic</strong> depuis le bouton bleu du haut (identifiants chiffrés sur cet appareil).
                </span>
              </label>
              <button
                type="submit"
                disabled={connecting}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-65 transition-colors whitespace-nowrap"
              >
                {connecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
                {connecting ? 'Connexion à melcloudhome.com…' : 'Connecter en lecture seule'}
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Astuce : une fois connecté avec l’option cochée, un simple clic sur le bouton bleu en haut reconnectera directement votre session.
              </p>
            </form>

            <details className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/60">
              <summary className="text-xs font-medium text-slate-600 cursor-pointer select-none hover:text-slate-900">
                Méthode avancée : connexion manuelle par cURL / cookie (secours)
              </summary>
              <form onSubmit={handleSubmitHomeToken} className="mt-3 space-y-3">
                <textarea
                  id="home-token"
                  rows={3}
                  required
                  placeholder="Collez ici le Copy as cURL (bash) de la requête context ou votre Cookie"
                  value={homeToken}
                  onChange={(e) => setHomeToken(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
                <button
                  type="submit"
                  disabled={connecting}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-65 transition-colors"
                >
                  {connecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  {connecting ? 'Connexion…' : 'Connecter via cURL / cookie'}
                </button>
              </form>
            </details>
          </div>
        )}

        {tab === 'melcloud_classic' && (
          <form onSubmit={handleSubmitClassic} className="max-w-md space-y-4">
            <div>
              <label htmlFor="classic-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                Email compte MELCloud Classic
              </label>
              <input
                id="classic-email"
                type="email"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="nom@domaine.fr"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div>
              <label htmlFor="classic-pass" className="block text-xs font-medium text-slate-700 mb-1.5">
                Mot de passe
              </label>
              <input
                id="classic-pass"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberQuick}
                onChange={(e) => setRememberQuick(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span>
                Activer la <strong>connexion rapide en 1 clic</strong> depuis le bouton bleu du haut (chiffré sur cet appareil).
              </span>
            </label>
            <button
              type="submit"
              disabled={connecting}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-65 transition-colors"
            >
              {connecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              {connecting ? 'Connexion à app.melcloud.com…' : 'Connecter en lecture seule'}
            </button>
          </form>
        )}

        {tab === 'local' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
              Pour des relevés 100 % locaux toutes les secondes sans passer par les serveurs cloud MELCloud Home, branchez un module ESP32 sur le port interne <span className="font-mono font-semibold text-slate-800">CN105</span> de la carte FTC6/FTC7 (en parallèle du Wi-Fi Mitsubishi).
            </p>
            <div className="relative bg-slate-900 text-slate-100 rounded-lg p-4 font-mono text-xs overflow-x-auto">
              <button
                type="button"
                onClick={handleCopyYaml}
                className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition-colors"
              >
                {copiedYaml ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                {copiedYaml ? 'Copié' : 'Copier YAML'}
              </button>
              <pre className="leading-relaxed">{ESPHOME_SNIPPET}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
