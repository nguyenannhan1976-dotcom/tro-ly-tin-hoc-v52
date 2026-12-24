import React from 'react';
import { AlertTriangle, Home, LogOut, X } from 'lucide-react';

interface SecondaryExitAction {
  label: string;
  onClick: () => void;
  variant?: 'indigo' | 'slate';
}

interface ExitConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  stayLabel?: string;
  confirmLabel?: string;
  confirmIcon?: 'home' | 'exit';
  secondaryAction?: SecondaryExitAction;
  onStay: () => void;
  onConfirm: () => void;
}

export const ExitConfirmModal: React.FC<ExitConfirmModalProps> = ({
  isOpen,
  title,
  message,
  stayLabel = 'Ở lại làm tiếp',
  confirmLabel = 'Thoát ngay',
  confirmIcon = 'exit',
  secondaryAction,
  onStay,
  onConfirm,
}) => {
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onStay();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onStay]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exit-confirm-modal-title"
      data-testid="exit-confirm-modal"
      onClick={onStay}
    >
      <div
        className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-5 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="exit-confirm-modal-title"
                className="text-base sm:text-lg font-black text-slate-900 leading-snug"
              >
                {title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">
                {message}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onStay}
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row-reverse flex-wrap items-stretch sm:items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onStay}
            data-testid="exit-confirm-stay-btn"
            className="flex-1 min-w-[130px] px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm shadow-sm transition-colors cursor-pointer"
          >
            {stayLabel}
          </button>

          <button
            type="button"
            onClick={onConfirm}
            data-testid="exit-confirm-proceed-btn"
            className="flex-1 min-w-[130px] px-4 py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {confirmIcon === 'home' ? (
              <Home className="w-4 h-4" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
            <span>{confirmLabel}</span>
          </button>

          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              data-testid="exit-confirm-secondary-btn"
              className={`w-full px-4 py-2.5 rounded-2xl font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer border ${
                secondaryAction.variant === 'indigo'
                  ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
              }`}
            >
              <Home className="w-4 h-4" />
              <span>{secondaryAction.label}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
