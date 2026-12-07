import { Check, Moon, Palette, Sun } from 'lucide-react';
import type { ThemeId } from '../shared/types.ts';

interface ThemeSelectorViewProps {
  theme: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
}

const THEMES: Array<{
  id: ThemeId;
  name: string;
  description: string;
  pageHex: string;
  cardHex: string;
  accentHex: string;
  textHex: string;
}> = [
  {
    id: 'clair',
    name: 'Clair',
    description: 'Fond gris perle et cartes blanches, lisibilité maximale en journée.',
    pageHex: '#F4F6F9',
    cardHex: '#FFFFFF',
    accentHex: '#0F172A',
    textHex: '#0F172A',
  },
  {
    id: 'sombre',
    name: 'Foncé',
    description: 'Interface nocturne reposante avec contrastes élevés sur les courbes.',
    pageHex: '#0B1120',
    cardHex: '#111827',
    accentHex: '#0284C7',
    textHex: '#F8FAFC',
  },
  {
    id: 'bleu',
    name: 'Bleu',
    description: 'Bleu glacier technique inspiré de l’univers climatique Mitsubishi.',
    pageHex: '#EEF5FD',
    cardHex: '#FFFFFF',
    accentHex: '#0284C7',
    textHex: '#0C4A6E',
  },
  {
    id: 'vert',
    name: 'Vert',
    description: 'Ambiance émeraude et sauge douce dédiée au suivi énergétique.',
    pageHex: '#EDF7F1',
    cardHex: '#FFFFFF',
    accentHex: '#059669',
    textHex: '#064E3B',
  },
];

export function ThemeSelectorView({ theme, onSelectTheme }: ThemeSelectorViewProps) {
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Thème de l’interface</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Choisissez l’apparence de votre cockpit et du miroir MELCloud Home (Clair, Foncé, Bleu ou Vert).
              </p>
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 font-medium">
            {theme === 'sombre' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            <span>Thème actif : {THEMES.find((t) => t.id === theme)?.name ?? 'Clair'}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {THEMES.map((item) => {
            const selected = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTheme(item.id)}
                className={`text-left rounded-xl border p-4 transition-all ${
                  selected
                    ? 'border-sky-600 ring-2 ring-sky-600/20 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                {/* Live color mini-preview */}
                <div
                  className="rounded-lg p-3 border mb-3 space-y-2"
                  style={{
                    backgroundColor: item.pageHex,
                    borderColor: item.id === 'sombre' ? '#334155' : '#cbd5e1',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div
                      className="h-2.5 w-14 rounded"
                      style={{ backgroundColor: item.accentHex }}
                    />
                    <div className="flex gap-1">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: item.accentHex }}
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: item.textHex, opacity: 0.45 }}
                      />
                    </div>
                  </div>
                  <div
                    className="rounded-md p-2 flex items-center justify-between"
                    style={{ backgroundColor: item.cardHex }}
                  >
                    <span
                      className="text-[11px] font-mono font-semibold"
                      style={{ color: item.textHex }}
                    >
                      20,5 °C
                    </span>
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                      style={{ backgroundColor: item.accentHex, color: '#ffffff' }}
                    >
                      Chauffe
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{item.name}</span>
                  {selected && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
                      <Check className="w-3.5 h-3.5" />
                      Actif
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{item.description}</p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
