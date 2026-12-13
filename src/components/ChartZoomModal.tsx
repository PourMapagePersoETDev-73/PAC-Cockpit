import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, X, ZoomIn } from 'lucide-react';
import { ChartExpandedContext } from './Charts.tsx';

interface ChartZoomButtonProps {
  onClick: () => void;
  title?: string;
}

export function ChartZoomButton({
  onClick,
  title = 'Agrandir le graphique',
}: ChartZoomButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-teal-700 transition-colors shrink-0"
    >
      <ZoomIn className="h-3.5 w-3.5" />
    </button>
  );
}

interface ChartZoomModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function ChartZoomModal({
  open,
  title,
  onClose,
  children,
}: ChartZoomModalProps) {
  const [size, setSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === 'undefined') return { w: 900, h: 560 };
    return {
      w: Math.min(Math.round(window.innerWidth * 0.9), 980),
      h: Math.min(Math.round(window.innerHeight * 0.82), 620),
    };
  });
  const [maximized, setMaximized] = useState(false);
  const dragRef = useRef<{
    dir: 'right' | 'bottom' | 'corner';
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setMaximized(false);
    setSize({
      w: Math.min(Math.round(window.innerWidth * 0.9), 980),
      h: Math.min(Math.round(window.innerHeight * 0.82), 620),
    });

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const onPointerMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const maxW = Math.max(460, window.innerWidth - 32);
      const maxH = Math.max(340, window.innerHeight - 32);
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      setSize({
        w:
          drag.dir === 'bottom'
            ? drag.startW
            : Math.max(420, Math.min(maxW, drag.startW + dx)),
        h:
          drag.dir === 'right'
            ? drag.startH
            : Math.max(320, Math.min(maxH, drag.startH + dy)),
      });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  if (!open) return null;

  const startResize =
    (dir: 'right' | 'bottom' | 'corner') => (ev: React.PointerEvent) => {
      ev.preventDefault();
      if (maximized) setMaximized(false);
      dragRef.current = {
        dir,
        startX: ev.clientX,
        startY: ev.clientY,
        startW: size.w,
        startH: size.h,
      };
    };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(ev) => ev.stopPropagation()}
        style={
          maximized
            ? { width: 'calc(100vw - 24px)', height: 'calc(100vh - 24px)' }
            : { width: `${size.w}px`, height: `${size.h}px`, maxWidth: '96vw', maxHeight: '92vh' }
        }
        className="relative flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100 shrink-0">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-slate-900 truncate">
              {title}
            </h3>
            <p className="text-[11px] text-slate-500 hidden sm:block">
              Glissez les bords ou le coin inférieur droit pour redimensionner
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setMaximized((m) => !m)}
              title={maximized ? 'Taille normale' : 'Plein écran'}
              aria-label={maximized ? 'Taille normale' : 'Plein écran'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
            >
              {maximized ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Fermer (Échap)"
              aria-label="Fermer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 p-5 overflow-hidden">
          <ChartExpandedContext.Provider value={true}>
            {children}
          </ChartExpandedContext.Provider>
        </div>

        {!maximized && (
          <>
            <div
              onPointerDown={startResize('right')}
              title="Redimensionner en largeur"
              className="absolute top-12 right-0 bottom-4 w-2 cursor-ew-resize hover:bg-teal-500/20"
            />
            <div
              onPointerDown={startResize('bottom')}
              title="Redimensionner en hauteur"
              className="absolute left-4 right-4 bottom-0 h-2 cursor-ns-resize hover:bg-teal-500/20"
            />
            <div
              onPointerDown={startResize('corner')}
              title="Redimensionner la fenêtre"
              className="absolute right-0 bottom-0 h-5 w-5 cursor-nwse-resize flex items-end justify-end p-1 text-slate-400 hover:text-teal-700"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path
                  d="M9 1L1 9M9 5L5 9"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
