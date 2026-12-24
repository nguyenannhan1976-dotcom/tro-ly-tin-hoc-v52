import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Share2,
  Copy,
  Check,
  QrCode,
  Laptop,
  CheckCircle,
  Sparkles,
  Download,
  Maximize2,
  Minimize2,
  AlertTriangle,
  Lock,
  Unlock,
} from 'lucide-react';
import { Worksheet } from '../../types';
import { ShareDeploymentStatusPanel } from './ShareDeploymentStatusPanel';
import {
  buildWorksheetShareUrl,
  copyTextSafely,
  fetchShareEnvironment,
  sanitizeDownloadFilename,
  ShareEnvInfo,
} from '../../utils/shareUtils';

export interface PublishSyncStatus {
  cloudSaved: boolean;
  serverSaved: boolean;
  cloudError?: string;
  serverError?: string;
}

interface WorksheetShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  worksheet: Worksheet;
  onOpenStudentView: () => void;
  publishStatus?: PublishSyncStatus | null;
  onRetryPublish?: () => Promise<void>;
  onTogglePublish?: (nextPublished: boolean) => Promise<void>;
}

export const WorksheetShareModal: React.FC<WorksheetShareModalProps> = ({
  isOpen,
  onClose,
  worksheet,
  onOpenStudentView,
  publishStatus,
  onRetryPublish,
  onTogglePublish,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copyMessage, setCopyMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isProjectorMode, setIsProjectorMode] = useState(false);
  const [envInfo, setEnvInfo] = useState<ShareEnvInfo | null>(null);
  const [checkingEnv, setCheckingEnv] = useState(false);
  const [togglingPublish, setTogglingPublish] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isWorksheetOpen = worksheet.isPublished !== false;
  const shareCode = worksheet.shareCode || `TH-${worksheet.id.slice(-6).toUpperCase()}`;

  const hasVerifiedPublicUrl = Boolean(envInfo?.publishedReachable && envInfo?.publicOrigin);
  const studentUrl = hasVerifiedPublicUrl
    ? buildWorksheetShareUrl(envInfo!.publicOrigin, worksheet.id, shareCode)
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
        width: 320,
        margin: 2,
        color: {
          dark: '#1e1b4b',
          light: '#ffffff',
        },
      },
      (err, url) => {
        if (active) {
          setQrDataUrl(!err && url ? url : '');
        }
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
      setCopyMessage({ type: 'success', text: 'Đã sao chép đường link làm bài thành công!' });
      setTimeout(() => setCopiedLink(false), 2200);
    } else {
      setCopyMessage({
        type: 'error',
        text: 'Trình duyệt chặn sao chép tự động. Thầy/Cô hãy chọn ô đường link và nhấn Ctrl+C (hoặc Cmd+C).',
      });
    }
  };

  const handleCopyCode = async () => {
    const ok = await copyTextSafely(shareCode);
    if (ok) {
      setCopiedCode(true);
      setCopyMessage({ type: 'success', text: `Đã sao chép mã bài làm ${shareCode}!` });
      setTimeout(() => setCopiedCode(false), 2200);
    } else {
      setCopyMessage({ type: 'error', text: 'Không thể sao chép mã tự động. Vui lòng bôi đen và chép thủ công.' });
    }
  };

  const handleDownloadQR = () => {
    if (!qrDataUrl) return;
    const safeLesson = sanitizeDownloadFilename(worksheet.lessonTitle || 'PhieuHocTap', 'PhieuHocTap');
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `MaQR_${safeLesson}_${shareCode}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setCopyMessage({ type: 'success', text: 'Đã tải hình ảnh mã QR (PNG) thành công!' });
  };

  const handleToggle = async () => {
    if (!onTogglePublish) return;
    setTogglingPublish(true);
    setActionError(null);
    try {
      await onTogglePublish(!isWorksheetOpen);
    } catch (err: any) {
      setActionError(err?.message || 'Không thể cập nhật trạng thái đóng/mở phiếu học tập.');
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

  // Full-screen projector view for classroom
  if (isProjectorMode) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-white font-sans">
        <div className="absolute top-6 right-6 flex items-center gap-3">
          <button
            onClick={() => setIsProjectorMode(false)}
            className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm transition-colors cursor-pointer"
          >
            <Minimize2 className="w-5 h-5" />
            <span>Thu nhỏ lại</span>
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-2xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="text-center space-y-4 max-w-2xl mx-auto animate-in zoom-in-95 duration-200">
          <span className="px-4 py-1.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30 font-bold text-sm uppercase tracking-widest inline-block">
            {worksheet.grade} • {worksheet.lessonTitle}
          </span>
          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight">
            QUÉT MÃ QR HOẶC NHẬP MÃ BÀI LÀM
          </h1>
          <p className="text-base text-slate-300">
            Các em học sinh dùng máy tính, máy tính bảng hoặc điện thoại quét mã bên dưới để vào làm phiếu học tập trực tuyến
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-8 pt-4">
            {hasVerifiedPublicUrl && qrDataUrl ? (
              <div className="p-4 bg-white rounded-3xl shadow-2xl ring-8 ring-white/10">
                <img src={qrDataUrl} alt="QR Code bài làm" className="w-56 h-56 rounded-2xl" />
                <span className="text-xs font-bold text-slate-600 block mt-2">Quét mã bằng Camera / Zalo</span>
              </div>
            ) : (
              <div className="p-6 rounded-3xl bg-amber-500/20 border border-amber-400/40 max-w-xs text-center space-y-2">
                <AlertTriangle className="w-8 h-8 text-amber-300 mx-auto" />
                <p className="text-sm font-black text-amber-200">Chưa tạo mã QR công khai</p>
                <p className="text-xs text-amber-100/90">
                  Cần xuất bản (Publish) ứng dụng lên đường dẫn công khai thực tế trước khi chiếu mã QR cho học sinh quét.
                </p>
              </div>
            )}

            <div className="p-6 rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 text-center flex flex-col items-center justify-center min-w-[260px]">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-widest">
                MÃ BÀI LÀM (PIN)
              </span>
              <span className="text-4xl sm:text-5xl font-black text-amber-400 font-mono tracking-wider my-3 select-all">
                {shareCode}
              </span>
              <span className="text-xs text-slate-300 max-w-xs">
                Mở Cổng Học Sinh &gt; Nhập mã <strong className="text-white">{shareCode}</strong>
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto font-sans">
      <div className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150 space-y-4 p-5 sm:p-7 max-h-[94vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-200 shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-black text-slate-900 uppercase">
                  GỬI LINK & MÃ QR CHO HỌC SINH
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                    isWorksheetOpen
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {isWorksheetOpen ? 'Đang mở nhận bài' : 'Đang tạm đóng'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Học sinh làm bài không cần đăng nhập Google • Hỗ trợ máy tính, tablet & điện thoại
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

        {/* 3-State Status Panel: Data Saved / Worksheet Published / Public Deployment */}
        <ShareDeploymentStatusPanel
          itemTypeLabel="Phiếu học tập"
          shareCode={shareCode}
          isItemPublishedOpen={isWorksheetOpen}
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

        {/* QR Code and PIN Code Split */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-3xl bg-slate-50 border border-slate-200 flex flex-col items-center justify-center text-center">
            <span className="text-[11px] font-black text-slate-700 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-indigo-600" />
              <span>Mã QR Làm Bài</span>
            </span>
            {hasVerifiedPublicUrl && qrDataUrl ? (
              <div className="p-2 bg-white rounded-2xl shadow-sm border border-slate-100">
                <img src={qrDataUrl} alt="QR Code" className="w-32 h-32 object-contain rounded-xl" />
              </div>
            ) : checkingEnv ? (
              <div className="w-32 h-32 bg-slate-200 animate-pulse rounded-2xl flex items-center justify-center text-[11px] font-bold text-slate-500">
                Đang kiểm tra...
              </div>
            ) : (
              <div className="w-32 h-32 rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50 flex flex-col items-center justify-center p-2 text-amber-800 gap-1">
                <QrCode className="w-7 h-7 text-amber-500" />
                <span className="text-[10px] font-bold leading-tight">
                  Chưa có URL công khai để tạo QR
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={handleDownloadQR}
              disabled={!hasVerifiedPublicUrl || !qrDataUrl}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs transition-colors shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>Tải mã QR (PNG)</span>
            </button>
          </div>

          <div className="p-4 rounded-3xl bg-linear-to-br from-indigo-500/10 via-sky-500/10 to-teal-500/10 border border-indigo-200 flex flex-col items-center justify-center text-center space-y-2.5">
            <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
              MÃ BÀI LÀM (PIN)
            </span>
            <div className="flex items-center justify-center gap-2">
              <span className="text-2xl sm:text-3xl font-black text-indigo-900 tracking-wider font-mono select-all">
                {shareCode}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="p-2 rounded-xl bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 transition-colors shadow-xs cursor-pointer"
                title="Sao chép mã"
              >
                {copiedCode ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsProjectorMode(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs transition-colors shadow-xs cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Chiếu toàn màn hình</span>
            </button>
            {onTogglePublish && (
              <button
                type="button"
                onClick={handleToggle}
                disabled={togglingPublish}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                  isWorksheetOpen
                    ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                }`}
              >
                {isWorksheetOpen ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>
                  {togglingPublish
                    ? 'Đang cập nhật...'
                    : isWorksheetOpen
                    ? 'Tạm đóng nhận bài'
                    : 'Mở lại nhận bài'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Direct Link Section */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="block text-xs font-bold text-slate-700">
              Đường link công khai cho học sinh:
            </label>
            {hasVerifiedPublicUrl && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                <CheckCircle className="w-3 h-3" />
                Đã xác minh truy cập
              </span>
            )}
          </div>
          {hasVerifiedPublicUrl ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={studentUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-300 text-xs font-mono text-slate-700 select-all truncate"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer shrink-0 flex items-center gap-1.5"
              >
                {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedLink ? 'Đã chép' : 'Sao chép Link'}</span>
              </button>
            </div>
          ) : (
            <div className="px-3.5 py-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>
                Chưa có đường link công khai hợp lệ. Sau khi bấm <strong>Publish</strong> và mở ứng dụng trên tên miền công khai, link &amp; mã QR sẽ tự động được tạo tại đây.
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="pt-1 flex flex-col sm:flex-row items-center gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenStudentView();
            }}
            className="w-full sm:flex-1 py-3 px-4 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            <Laptop className="w-4 h-4" />
            <span>Mở thử giao diện Học sinh</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto py-3 px-5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
          >
            Đóng
          </button>
        </div>

        {/* Teacher Note */}
        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 space-y-1">
          <p className="font-bold text-slate-700 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Lưu trữ bền vững & bảo mật:</span>
          </p>
          <p>
            • Phiếu đã xuất bản lưu trên Cloud Firestore & máy chủ, link giữ nguyên sau khi tải lại trang hoặc khởi động lại.
          </p>
          <p>
            • Giáo viên bấm <strong>&quot;Tổng Hợp &amp; Đánh Giá&quot;</strong> để xem điểm, xuất Excel hoặc đồng bộ Google Sheets.
          </p>
        </div>
      </div>
    </div>
  );
};
