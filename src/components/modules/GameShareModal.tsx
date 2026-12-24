import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Copy,
  Check,
  QrCode,
  Gamepad2,
  Sparkles,
  Download,
  AlertTriangle,
  CheckCircle,
  Lock,
  Unlock,
} from 'lucide-react';
import { GameItem } from '../../types';
import { ShareDeploymentStatusPanel } from './ShareDeploymentStatusPanel';
import { getGameCountBadgeText, getGameTypeMeta } from '../../utils/gameMeta';
import {
  buildGameShareUrl,
  copyTextSafely,
  fetchShareEnvironment,
  sanitizeDownloadFilename,
  ShareEnvInfo,
} from '../../utils/shareUtils';
import type { PublishSyncStatus } from './WorksheetShareModal';

interface GameShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  game: GameItem;
  onOpenStudentGame: () => void;
  publishStatus?: PublishSyncStatus | null;
  onRetryPublish?: () => Promise<void>;
  onTogglePublish?: (nextPublished: boolean) => Promise<void>;
}

export const GameShareModal: React.FC<GameShareModalProps> = ({
  isOpen,
  onClose,
  game,
  onOpenStudentGame,
  publishStatus,
  onRetryPublish,
  onTogglePublish,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);
  const [copyMessage, setCopyMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [envInfo, setEnvInfo] = useState<ShareEnvInfo | null>(null);
  const [checkingEnv, setCheckingEnv] = useState(false);
  const [togglingPublish, setTogglingPublish] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isGameOpen = game.isPublished !== false;
  const pinCode = game.shareCode || `PIN-${game.id.slice(-6).toUpperCase()}`;

  const hasVerifiedPublicUrl = Boolean(envInfo?.publishedReachable && envInfo?.publicOrigin);
  const studentUrl = hasVerifiedPublicUrl
    ? buildGameShareUrl(envInfo!.publicOrigin, game.id, pinCode)
    : '';

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setActionError(null);
    setCopyMessage(null);
    setCheckingEnv(true);
    fetchShareEnvironment(false)
      .then((info) => {
        if (!active) return;
        setEnvInfo(info);
      })
      .finally(() => {
        if (active) setCheckingEnv(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !studentUrl) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(
      studentUrl,
      {
        width: 280,
        margin: 2,
        color: {
          dark: '#064e3b',
          light: '#ffffff',
        },
      },
      (err, url) => {
        if (active) setQrDataUrl(!err && url ? url : '');
      }
    );
    return () => {
      active = false;
    };
  }, [isOpen, studentUrl]);

  if (!isOpen) return null;

  const handleRecheckEnv = async () => {
    setCheckingEnv(true);
    try {
      const info = await fetchShareEnvironment(true);
      setEnvInfo(info);
    } finally {
      setCheckingEnv(false);
    }
  };

  const handleCopyLink = async () => {
    if (!hasVerifiedPublicUrl || !studentUrl) {
      setCopyMessage({
        type: 'error',
        text: 'Chưa có đường dẫn công khai hợp lệ để sao chép. Thầy/Cô hãy Publish ứng dụng trước!',
      });
      return;
    }
    const ok = await copyTextSafely(studentUrl);
    if (ok) {
      setCopiedLink(true);
      setCopyMessage({ type: 'success', text: 'Đã sao chép đường link trò chơi thành công!' });
      setTimeout(() => setCopiedLink(false), 2200);
    } else {
      setCopyMessage({
        type: 'error',
        text: 'Trình duyệt chặn sao chép tự động. Thầy/Cô hãy chọn ô đường link và nhấn Ctrl+C (hoặc Cmd+C).',
      });
    }
  };

  const handleCopyPin = async () => {
    const ok = await copyTextSafely(pinCode);
    if (ok) {
      setCopiedPin(true);
      setCopyMessage({ type: 'success', text: `Đã sao chép mã PIN ${pinCode}!` });
      setTimeout(() => setCopiedPin(false), 2200);
    } else {
      setCopyMessage({ type: 'error', text: 'Không thể sao chép mã PIN tự động. Vui lòng chép thủ công.' });
    }
  };

  const handleDownloadQR = () => {
    if (!qrDataUrl) return;
    const safeTitle = sanitizeDownloadFilename(game.title || 'TroChoi', 'TroChoi');
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `MaQR_${safeTitle}_${pinCode}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setCopyMessage({ type: 'success', text: 'Đã tải mã QR trò chơi (PNG) thành công!' });
  };

  const handleToggle = async () => {
    if (!onTogglePublish) return;
    setTogglingPublish(true);
    setActionError(null);
    try {
      await onTogglePublish(!isGameOpen);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể cập nhật trạng thái đóng/mở phòng trò chơi.');
    } finally {
      setTogglingPublish(false);
    }
  };

  const handleRetry = async () => {
    if (!onRetryPublish) return;
    setRetrying(true);
    setActionError(null);
    try {
      await onRetryPublish();
    } catch (err: any) {
      setActionError(err?.message || 'Xuất bản lại chưa thành công. Vui lòng thử lại.');
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto font-sans">
      <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150 space-y-4 p-5 sm:p-7 max-h-[94vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-200 shrink-0">
              <Gamepad2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-black text-slate-900 uppercase">
                  XUẤT BẢN & GỬI LINK TRÒ CHƠI
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                    isGameOpen ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {isGameOpen ? 'Đang mở phòng' : 'Đang tạm đóng'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Học sinh tham gia không cần đăng nhập Google • Hỗ trợ máy tính, tablet & điện thoại
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-State Status Panel: Data Saved / Game Published / Public Deployment */}
        <ShareDeploymentStatusPanel
          itemTypeLabel="Trò chơi"
          shareCode={pinCode}
          isItemPublishedOpen={isGameOpen}
          publishStatus={publishStatus}
          onRetryPublish={onRetryPublish ? handleRetry : undefined}
          retrying={retrying}
          envInfo={envInfo}
          checkingEnv={checkingEnv}
          onRecheckEnv={handleRecheckEnv}
          onEnvUpdated={(nextEnv) => {
            setEnvInfo(nextEnv);
            setCopyMessage(null);
          }}
        />

        {actionError && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-xs text-rose-900 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {copyMessage && (
          <div
            className={`p-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
              copyMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {copyMessage.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{copyMessage.text}</span>
          </div>
        )}

        {/* PIN Code Box */}
        <div className="p-5 rounded-3xl bg-linear-to-br from-emerald-500/10 via-teal-500/10 to-sky-500/10 border-2 border-emerald-300 text-center space-y-2.5 relative overflow-hidden">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-black uppercase">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>MÃ PIN PHÒNG CHƠI (CHIẾU LÊN BẢNG)</span>
          </div>

          <div className="flex items-center justify-center gap-3 pt-1">
            <span className="text-2xl sm:text-3xl font-black text-emerald-950 tracking-wider font-mono select-all">
              {pinCode}
            </span>
            <button
              type="button"
              onClick={handleCopyPin}
              className="p-2.5 rounded-2xl bg-white border border-emerald-200 hover:bg-emerald-50 text-emerald-700 transition-colors shadow-xs cursor-pointer"
              title="Sao chép mã PIN"
            >
              {copiedPin ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>

          {onTogglePublish && (
            <button
              type="button"
              onClick={handleToggle}
              disabled={togglingPublish}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                isGameOpen
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
              }`}
            >
              {isGameOpen ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>
                {togglingPublish
                  ? 'Đang cập nhật...'
                  : isGameOpen
                  ? 'Tạm đóng phòng chơi'
                  : 'Mở lại phòng chơi'}
              </span>
            </button>
          )}
        </div>

        {/* Direct Link Section */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="block text-xs font-bold text-slate-700">
              Liên kết công khai cho học sinh:
            </label>
            {hasVerifiedPublicUrl && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                <CheckCircle className="w-3 h-3" />
                Đã xác minh truy cập
              </span>
            )}
          </div>
          {hasVerifiedPublicUrl ? (
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={studentUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 font-mono truncate focus:outline-hidden"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 transition-all shadow-xs cursor-pointer shrink-0"
              >
                {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedLink ? 'Đã chép' : 'Sao chép link'}</span>
              </button>
            </div>
          ) : (
            <div className="px-3.5 py-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-600">
              Chưa có đường link công khai hợp lệ. Sau khi bấm <strong>Publish</strong> và mở ứng dụng trên tên miền công khai, link &amp; mã QR sẽ tự động được tạo tại đây.
            </div>
          )}
        </div>

        {/* Real QR Code Presentation Box */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {hasVerifiedPublicUrl && qrDataUrl ? (
              <div className="p-1.5 rounded-xl bg-white border border-slate-200 shadow-2xs shrink-0">
                <img src={qrDataUrl} alt="QR Code trò chơi" className="w-20 h-20 object-contain rounded-lg" />
              </div>
            ) : checkingEnv ? (
              <div className="w-20 h-20 rounded-xl bg-slate-200 animate-pulse shrink-0" />
            ) : (
              <div className="w-20 h-20 rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 flex items-center justify-center shrink-0">
                <QrCode className="w-7 h-7 text-amber-500" />
              </div>
            )}
            <div>
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-emerald-600" />
                <span>
                  {hasVerifiedPublicUrl
                    ? 'Quét mã QR để vào phòng chơi'
                    : 'Mã QR sẽ hiển thị sau khi Publish'}
                </span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {hasVerifiedPublicUrl
                  ? 'Phù hợp máy tính, máy tính bảng, điện thoại học sinh'
                  : 'Không tạo QR giả trỏ tới Preview hoặc địa chỉ chưa sẵn sàng'}
              </p>
              <button
                type="button"
                onClick={handleDownloadQR}
                disabled={!hasVerifiedPublicUrl || !qrDataUrl}
                className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Download className="w-3 h-3 text-emerald-600" />
                <span>Tải QR (PNG)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Game summary info */}
        <div className="text-xs text-slate-600 space-y-1 bg-slate-50/70 p-3.5 rounded-2xl border border-slate-200/80">
          <div className="flex justify-between font-medium gap-2">
            <span>Tên trò chơi:</span>
            <span className="font-bold text-slate-900 text-right">{game.title}</span>
          </div>
          <div className="flex justify-between font-medium gap-2">
            <span>Kiểu trò chơi:</span>
            <span className="font-bold text-slate-900">
              {getGameTypeMeta(game.gameType).emoji} {getGameTypeMeta(game.gameType).shortName}
            </span>
          </div>
          <div className="flex justify-between font-medium gap-2">
            <span>Khối &amp; Bài học:</span>
            <span className="font-bold text-slate-900 text-right">{game.grade} • {game.lessonTitle}</span>
          </div>
          <div className="flex justify-between font-medium gap-2">
            <span>Quy mô nội dung:</span>
            <span className="font-bold text-slate-900">
              {getGameCountBadgeText(game)}
              {['memory_card', 'matching', 'rocket_race', 'crossword'].includes(game.gameType)
                ? ''
                : ` • ${game.timePerQuestionSeconds || getGameTypeMeta(game.gameType).defaultTimeSeconds}s/lượt`}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenStudentGame();
            }}
            className="w-full flex-1 py-3.5 rounded-2xl bg-linear-to-r from-emerald-500 via-teal-500 to-sky-500 hover:from-emerald-600 hover:to-teal-600 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
          >
            <Gamepad2 className="w-4 h-4" />
            <span>MỞ THỬ MÀN HÌNH HỌC SINH</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
