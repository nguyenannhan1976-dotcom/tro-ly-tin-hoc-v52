import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Globe,
  Info,
  KeyRound,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import {
  clearCustomPublicUrl,
  saveAndVerifyPublicUrl,
  ShareEnvInfo,
} from '../../utils/shareUtils';
import type { PublishSyncStatus } from './WorksheetShareModal';

interface ShareDeploymentStatusPanelProps {
  itemTypeLabel: string; // "Phiếu học tập" | "Trò chơi"
  shareCode: string;
  isItemPublishedOpen: boolean;
  publishStatus?: PublishSyncStatus | null;
  onRetryPublish?: () => Promise<void>;
  retrying?: boolean;
  envInfo: ShareEnvInfo | null;
  checkingEnv: boolean;
  onRecheckEnv: () => Promise<void>;
  onEnvUpdated: (nextEnv: ShareEnvInfo) => void;
}

function formatCheckedTime(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function getSourceLabel(source?: ShareEnvInfo['publicUrlSource']): string {
  switch (source) {
    case 'env':
      return 'Cấu hình môi trường triển khai';
    case 'teacher_config':
      return 'URL công khai do giáo viên cấu hình';
    case 'runtime_host':
      return 'Tự động nhận diện từ tên miền Production';
    default:
      return 'Chưa có';
  }
}

export const ShareDeploymentStatusPanel: React.FC<ShareDeploymentStatusPanelProps> = ({
  itemTypeLabel,
  shareCode,
  isItemPublishedOpen,
  publishStatus,
  onRetryPublish,
  retrying = false,
  envInfo,
  checkingEnv,
  onRecheckEnv,
  onEnvUpdated,
}) => {
  const [showConfigForm, setShowConfigForm] = useState(false);
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);
  const [clearingUrl, setClearingUrl] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const hasVerifiedPublicUrl = Boolean(envInfo?.publishedReachable && envInfo?.publicOrigin);
  const cloudSaved = publishStatus ? publishStatus.cloudSaved : null;
  const serverSaved = publishStatus ? publishStatus.serverSaved : null;
  const hasSyncFailure = publishStatus && !publishStatus.cloudSaved && !publishStatus.serverSaved;
  const hasPartialFailure =
    publishStatus && publishStatus.cloudSaved !== publishStatus.serverSaved;

  const isDataSavedOk = publishStatus
    ? publishStatus.cloudSaved && publishStatus.serverSaved
    : true;

  const checkedTimeText = formatCheckedTime(envInfo?.checkedAt);
  const envLabelText =
    envInfo?.environmentLabel === 'production'
      ? 'Production'
      : envInfo?.environmentLabel === 'preview'
      ? 'Preview (Xem trước)'
      : envInfo?.environmentLabel === 'localhost'
      ? 'Localhost (Cục bộ)'
      : 'Đang kiểm tra...';

  const handleSaveCustomUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigFeedback(null);
    const trimmed = customUrlInput.trim();
    if (!trimmed) {
      setConfigFeedback({
        type: 'error',
        text: 'Vui lòng dán đường dẫn công khai sau khi Publish (ví dụ: https://ten-mien.run.app).',
      });
      return;
    }
    setSavingUrl(true);
    try {
      const result = await saveAndVerifyPublicUrl(trimmed);
      if (!result.ok || !result.env) {
        setConfigFeedback({
          type: 'error',
          text: result.error || 'Chưa xác minh được URL công khai này.',
        });
        return;
      }
      onEnvUpdated(result.env);
      setCustomUrlInput('');
      setConfigFeedback({
        type: 'success',
        text: `Đã xác minh & lưu URL công khai: ${result.savedUrl}. Link & mã QR học sinh đã sẵn sàng!`,
      });
    } finally {
      setSavingUrl(false);
    }
  };

  const handleClearCustomUrl = async () => {
    setConfigFeedback(null);
    setClearingUrl(true);
    try {
      const result = await clearCustomPublicUrl();
      if (!result.ok || !result.env) {
        setConfigFeedback({
          type: 'error',
          text: result.error || 'Không thể xóa URL tùy chỉnh.',
        });
        return;
      }
      onEnvUpdated(result.env);
      setConfigFeedback({
        type: 'success',
        text: 'Đã xóa URL tùy chỉnh. Hệ thống quay về chế độ tự động nhận diện.',
      });
    } finally {
      setClearingUrl(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* 3 clearly separated states */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 space-y-2 text-xs">
        {/* State 1: Data Persistence */}
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
            hasSyncFailure
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : hasPartialFailure
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {hasSyncFailure || hasPartialFailure ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            )}
            <div className="space-y-0.5">
              <p className="font-black">
                1. Đã lưu dữ liệu:{' '}
                <span className="font-bold">
                  {hasSyncFailure
                    ? 'Chưa lưu được'
                    : hasPartialFailure
                    ? 'Đã lưu một phần'
                    : isDataSavedOk
                    ? 'Hoàn tất'
                    : 'Đang kiểm tra'}
                </span>
              </p>
              <div className="flex items-center gap-3 flex-wrap text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1">
                  <Cloud className="w-3 h-3" />
                  Cloud Firestore:{' '}
                  {cloudSaved === null ? 'Đã đồng bộ' : cloudSaved ? 'Đã lưu' : 'Chưa lưu'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Server className="w-3 h-3" />
                  Máy chủ:{' '}
                  {serverSaved === null ? 'Đã đồng bộ' : serverSaved ? 'Đã lưu' : 'Chưa lưu'}
                </span>
              </div>
              {(publishStatus?.cloudError || publishStatus?.serverError) && (
                <p className="text-[11px] opacity-90 pt-0.5">
                  {publishStatus.cloudError ? `• Cloud: ${publishStatus.cloudError} ` : ''}
                  {publishStatus.serverError ? `• Máy chủ: ${publishStatus.serverError}` : ''}
                </p>
              )}
            </div>
          </div>

          {(hasSyncFailure || hasPartialFailure) && onRetryPublish && (
            <button
              type="button"
              onClick={onRetryPublish}
              disabled={retrying}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
              <span>
                {retrying
                  ? 'Đang đồng bộ...'
                  : !publishStatus?.cloudSaved && publishStatus?.serverSaved
                  ? 'Đồng bộ lại Cloud'
                  : 'Thử lưu lại'}
              </span>
            </button>
          )}
        </div>

        {/* State 2: Worksheet/Game Publish Status */}
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
            isItemPublishedOpen
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-slate-100 border-slate-300 text-slate-700'
          }`}
        >
          <div className="flex items-start gap-2">
            {isItemPublishedOpen ? (
              <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
            )}
            <div>
              <p className="font-black">
                2. Đã xuất bản bài tập:{' '}
                <span className="font-bold">
                  {isItemPublishedOpen
                    ? `${itemTypeLabel} đã mở nhận bài`
                    : `${itemTypeLabel} đang tạm đóng`}
                </span>
              </p>
              <p className="text-[11px] font-semibold opacity-90">
                Mã truy cập (PIN): <span className="font-mono font-black">{shareCode}</span>
              </p>
            </div>
          </div>
        </div>

        {/* State 3: Public App Deployment Status */}
        <div
          className={`rounded-xl border px-3 py-2.5 space-y-2 ${
            hasVerifiedPublicUrl
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              {hasVerifiedPublicUrl ? (
                <Globe className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              )}
              <div className="space-y-0.5">
                <p className="font-black">
                  3. Đã triển khai ứng dụng công khai:{' '}
                  <span className="font-bold">
                    {checkingEnv
                      ? 'Đang kiểm tra...'
                      : hasVerifiedPublicUrl
                      ? 'Đã sẵn sàng'
                      : envInfo?.statusReason === 'localhost'
                      ? 'Đang chạy cục bộ'
                      : envInfo?.statusReason === 'http_error'
                      ? `Chưa sẵn sàng (HTTP ${envInfo.rootHttpStatus || envInfo.publishedHttpStatus || '?'})`
                      : envInfo?.statusReason === 'route_error'
                      ? `Lỗi cổng học sinh (HTTP ${envInfo.studentHttpStatus || '?'})`
                      : 'Chưa Publish'}
                  </span>
                </p>
                <p className="text-[11px] opacity-90">
                  Môi trường hiện tại: <strong>{envLabelText}</strong>
                  {checkedTimeText ? ` • Kiểm tra lúc ${checkedTimeText}` : ''}
                </p>
                {hasVerifiedPublicUrl && (
                  <p className="text-[11px] font-semibold text-emerald-800">
                    Nguồn URL: {getSourceLabel(envInfo?.publicUrlSource)}
                    {envInfo?.rootHttpStatus ? ` • / (HTTP ${envInfo.rootHttpStatus})` : ''}
                    {envInfo?.studentHttpStatus
                      ? ` • /?mode=student (HTTP ${envInfo.studentHttpStatus})`
                      : ''}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onRecheckEnv}
              disabled={checkingEnv}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
              title="Kiểm tra lại URL công khai và cổng học sinh"
            >
              <RefreshCw className={`w-3 h-3 ${checkingEnv ? 'animate-spin' : ''}`} />
              <span>{checkingEnv ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</span>
            </button>
          </div>

          {!hasVerifiedPublicUrl && envInfo && (
            <div className="space-y-2 pt-0.5 text-[11px] leading-relaxed">
              <p className="text-amber-900">
                <strong>Lưu ý:</strong> Dữ liệu bài tập của Thầy/Cô{' '}
                <strong>không bị lỗi</strong> — chỉ cần xuất bản (Publish) ứng dụng để tạo địa chỉ công khai hợp lệ cho học sinh mở từ máy khác.
              </p>
              <div className="rounded-lg bg-white/80 border border-amber-200 p-2.5 space-y-1 text-slate-700">
                <p className="font-black text-slate-900">
                  Hướng dẫn Publish thủ công (3 bước):
                </p>
                <ol className="list-decimal list-inside space-y-0.5">
                  <li>
                    Bấm nút <strong>Publish / Share / Deploy</strong> ở góc trên bên phải của Google AI Studio và chờ hoàn tất.
                  </li>
                  <li>
                    Mở ứng dụng từ <strong>đường dẫn công khai vừa được cấp</strong> (không phải link Preview <code>ais-dev-*</code>).
                  </li>
                  <li>
                    Hoặc dán đường dẫn công khai đó vào mục <strong>Cấu hình URL công khai</strong> bên dưới để hệ thống kiểm tra và tạo ngay link + mã QR.
                  </li>
                </ol>
              </div>
              {envInfo.statusReason !== 'not_deployed' && envInfo.statusMessage && (
                <p className="text-[11px] text-amber-900 font-semibold">
                  Chi tiết kiểm tra: {envInfo.statusMessage}
                </p>
              )}
            </div>
          )}

          {/* Collapsible Teacher Public URL Config */}
          <div className="pt-1 border-t border-black/10">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setShowConfigForm((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-800 hover:text-indigo-950 cursor-pointer"
              >
                {showConfigForm ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>Cấu hình URL công khai đã Publish</span>
              </button>

              {envInfo?.publicUrlSource === 'teacher_config' && (
                <button
                  type="button"
                  onClick={handleClearCustomUrl}
                  disabled={clearingUrl}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{clearingUrl ? 'Đang xóa...' : 'Xóa URL tùy chỉnh'}</span>
                </button>
              )}
            </div>

            {showConfigForm && (
              <form onSubmit={handleSaveCustomUrl} className="mt-2 space-y-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={customUrlInput}
                    onChange={(e) => setCustomUrlInput(e.target.value)}
                    placeholder="https://ten-mien-da-publish.run.app"
                    className="flex-1 px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-mono text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-400"
                  />
                  <button
                    type="submit"
                    disabled={savingUrl}
                    className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {savingUrl ? 'Đang xác minh...' : 'Xác minh & Lưu URL'}
                  </button>
                </div>
                <p className="text-[10px] text-slate-600">
                  Hệ thống chỉ lưu khi URL bắt đầu bằng <code>https://</code>, là tên miền công khai hợp lệ (không phải <code>localhost</code> hoặc <code>ais-dev-*</code>) và kiểm tra thành công cả <code>/</code> lẫn <code>/?mode=student</code>.
                </p>
              </form>
            )}

            {configFeedback && (
              <div
                className={`mt-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border ${
                  configFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {configFeedback.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
