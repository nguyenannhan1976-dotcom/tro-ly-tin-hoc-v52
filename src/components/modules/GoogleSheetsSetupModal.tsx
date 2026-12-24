import React, { useState, useEffect } from 'react';
import {
  X,
  FileSpreadsheet,
  Check,
  Copy,
  ExternalLink,
  HelpCircle,
  AlertCircle,
  RefreshCw,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Download,
  ShieldCheck,
  CheckCircle,
} from 'lucide-react';
import {
  getSheetsConfig,
  saveSheetsConfig,
  testGoogleSheetsConnection,
} from '../../services/googleSheetsSync';

interface GoogleSheetsSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  worksheetId?: string;
  onConnectionSuccess?: (config: { webAppUrl: string; spreadsheetUrl?: string; spreadsheetName?: string }) => void;
}

export const APPS_SCRIPT_CODE = String.raw`/**
 * TRỢ LÝ GIÁO VIÊN TIN HỌC TIỂU HỌC - GOOGLE APPS SCRIPT ĐỒNG BỘ 3 TRANG TÍNH
 * Bản quyền: Thầy Nguyễn Ân Nhân - Trường Tiểu học Lạc Long Quân
 */

const SHEET_NAME = 'Bảng Điểm Tin Học';
const DETAIL_SHEET_NAME = 'Chi tiết từng câu';
const ANALYTICS_SHEET_NAME = 'Thống kê câu & KT sai';

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    return responseJSON({
      status: 'ok',
      message: 'Kết nối Google Apps Script thành công!',
      spreadsheetName: ss.getName(),
      spreadsheetUrl: ss.getUrl(),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return responseJSON({
      status: 'error',
      error: err.toString()
    });
  }
}

function ensureSheetWithHeader(ss, name, headers, bgColor) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    const headerRange = sh.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground(bgColor || '#0f766e');
    headerRange.setFontColor('#ffffff');
    headerRange.setHorizontalAlignment('center');
    headerRange.setVerticalAlignment('middle');
    sh.setRowHeight(1, 34);
    sh.setFrozenRows(1);
  }
  return sh;
}

function normalizeClassLabel(raw) {
  let normalizedClass = String(raw || '').trim();
  const legacyMatch = normalizedClass.match(/^(?:Lớp\s*)?([345])\s*[A-Za-z\/._-]\s*([1-9])$/i);
  if (legacyMatch) {
    normalizedClass = 'Lớp ' + legacyMatch[1] + '/' + legacyMatch[2];
  } else if (normalizedClass && !normalizedClass.toLowerCase().startsWith('lớp')) {
    normalizedClass = 'Lớp ' + normalizedClass;
  }
  return normalizedClass;
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return responseJSON({ success: false, error: 'Không nhận được dữ liệu tải lên' });
    }

    const payload = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // 1. Kiểm tra kết nối
    if (payload.action === 'ping') {
      return responseJSON({
        success: true,
        status: 'ok',
        message: 'Kiểm tra kết nối thành công!',
        spreadsheetName: ss.getName(),
        spreadsheetUrl: ss.getUrl()
      });
    }

    // 2. Nhận bài nộp để đồng bộ
    const submissions = payload.submissions || [];
    if (!submissions || submissions.length === 0) {
      return responseJSON({
        success: false,
        error: 'Chưa có kết quả học sinh để đồng bộ. Vui lòng cho học sinh nộp bài trước.'
      });
    }

    // Sheet 1: Tổng hợp kết quả học sinh (tương thích ngược với tên SHEET_NAME cũ)
    const headers = [
      'Mã bài nộp (ID)',
      'Khối lớp',
      'Tên lớp',
      'Tên bài học',
      'Tên phiếu / Trò chơi',
      'Họ và tên học sinh',
      'Số máy tính',
      'Thời gian nộp bài',
      'Số câu đúng',
      'Số câu sai',
      'Điểm số',
      'Đánh giá (TT27)',
      'Số sao khen',
      'Trạng thái chấm bài',
      'Nhận xét của giáo viên',
      'Chi tiết câu trả lời',
      'Thời điểm đồng bộ'
    ];
    const sheet = ensureSheetWithHeader(ss, SHEET_NAME, headers, '#0f766e');

    const lastRow = sheet.getLastRow();
    const existingIds = {};
    if (lastRow > 1) {
      const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      idValues.forEach((row, idx) => {
        const id = String(row[0]).trim();
        if (id) existingIds[id] = idx + 2;
      });
    }

    let insertedCount = 0;
    let updatedCount = 0;
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss');

    submissions.forEach(sub => {
      const subId = String(sub.submissionId || sub.id || '').trim();
      if (!subId) return;

      const normalizedClass = normalizeClassLabel(sub.className);
      const rowData = [
        subId,
        sub.grade || payload.grade || 'Lớp 3',
        normalizedClass,
        sub.lessonTitle || payload.lessonTitle || '',
        sub.worksheetTitle || payload.worksheetTitle || 'Phiếu học tập',
        sub.studentName || '',
        sub.computerNumber || '',
        sub.submittedAtFormatted || sub.submittedAt || '',
        sub.correctCount !== undefined ? sub.correctCount : '',
        sub.wrongCount !== undefined ? sub.wrongCount : '',
        sub.score !== undefined ? sub.score : '',
        sub.tt27Rating || '',
        sub.stars ? (sub.stars + ' ⭐') : '',
        sub.status || 'Đã đánh giá',
        sub.teacherComment || '',
        sub.answersSummary || '',
        nowStr
      ];

      if (existingIds[subId]) {
        const rowIdx = existingIds[subId];
        sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
        updatedCount++;
      } else {
        sheet.appendRow(rowData);
        existingIds[subId] = sheet.getLastRow();
        insertedCount++;
      }
    });

    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 2, sheet.getLastRow() - 1, 2).setHorizontalAlignment('center');
      sheet.getRange(2, 7, sheet.getLastRow() - 1, 1).setHorizontalAlignment('center');
      sheet.getRange(2, 9, sheet.getLastRow() - 1, 5).setHorizontalAlignment('center');
    }

    // Sheet 2: Chi tiết từng câu trả lời (upsert theo detailId để hỗ trợ cập nhật từng học sinh)
    const detailRows = payload.detailRows || [];
    if (Array.isArray(detailRows) && detailRows.length > 0) {
      const detailHeaders = [
        'Mã chi tiết (ID)',
        'Mã bài nộp',
        'Họ và tên',
        'Lớp',
        'Số máy',
        'Bài học',
        'Câu số',
        'Dạng câu hỏi',
        'Nội dung câu hỏi',
        'Câu trả lời của HS',
        'Đáp án đúng',
        'Kết quả',
        'Điểm đạt',
        'Điểm tối đa',
        'Phân tích lỗi',
        'Kiến thức',
        'Ghi chú GV theo câu',
        'Nhận xét chung GV',
        'Thời điểm đồng bộ'
      ];
      const detailSheet = ensureSheetWithHeader(ss, DETAIL_SHEET_NAME, detailHeaders, '#0369a1');
      const dLast = detailSheet.getLastRow();
      const existingDetailIds = {};
      if (dLast > 1) {
        const dIds = detailSheet.getRange(2, 1, dLast - 1, 1).getValues();
        dIds.forEach((r, idx) => {
          const id = String(r[0]).trim();
          if (id) existingDetailIds[id] = idx + 2;
        });
      }

      detailRows.forEach(d => {
        const detailId = String(d.detailId || '').trim();
        if (!detailId) return;
        const row = [
          detailId,
          d.submissionId || '',
          d.studentName || '',
          normalizeClassLabel(d.className),
          d.computerNumber || '',
          d.lessonTitle || '',
          d.questionIndex !== undefined ? d.questionIndex : '',
          d.questionType || '',
          d.prompt || '',
          d.studentAnswer || '',
          d.correctAnswer || '',
          d.resultLabel || '',
          d.scoreEarned !== undefined ? d.scoreEarned : '',
          d.maxScore !== undefined ? d.maxScore : '',
          d.errorLocation || '',
          d.knowledgeLabel || '',
          d.teacherNote || '',
          d.teacherComment || '',
          nowStr
        ];
        if (existingDetailIds[detailId]) {
          detailSheet.getRange(existingDetailIds[detailId], 1, 1, row.length).setValues([row]);
        } else {
          detailSheet.appendRow(row);
          existingDetailIds[detailId] = detailSheet.getLastRow();
        }
      });
    }

    // Sheet 3: Thống kê câu & kiến thức sai (cập nhật mới theo phạm vi lọc vừa đồng bộ)
    const analyticsRows = payload.analyticsRows || [];
    if (Array.isArray(analyticsRows) && analyticsRows.length > 0) {
      const analyticsHeaders = [
        'Nhóm thống kê',
        'Mục',
        'Nội dung / Kiến thức',
        'Số lượt chấm',
        'Số sai / thiếu',
        'Tỉ lệ sai (%)',
        'Học sinh cần hỗ trợ',
        'Gợi ý ôn tập',
        'Phạm vi đồng bộ',
        'Thời điểm cập nhật'
      ];
      let aSheet = ss.getSheetByName(ANALYTICS_SHEET_NAME);
      if (!aSheet) {
        aSheet = ss.insertSheet(ANALYTICS_SHEET_NAME);
      } else {
        aSheet.clearContents();
      }
      aSheet.appendRow(analyticsHeaders);
      const aHeaderRange = aSheet.getRange(1, 1, 1, analyticsHeaders.length);
      aHeaderRange.setFontWeight('bold');
      aHeaderRange.setBackground('#b45309');
      aHeaderRange.setFontColor('#ffffff');
      aHeaderRange.setHorizontalAlignment('center');
      aSheet.setFrozenRows(1);

      const outRows = analyticsRows.map(a => [
        a.group || '',
        a.label || '',
        a.content || '',
        a.totalSeen !== undefined ? a.totalSeen : '',
        a.issueCount !== undefined ? a.issueCount : '',
        a.errorRate || '',
        a.affectedStudents || '',
        a.reviewActivity || '',
        payload.filterScope || payload.lessonTitle || '',
        nowStr
      ]);
      if (outRows.length > 0) {
        aSheet.getRange(2, 1, outRows.length, analyticsHeaders.length).setValues(outRows);
      }
    }

    return responseJSON({
      success: true,
      message: 'Đồng bộ Google Sheets thành công (3 trang tính)!',
      count: submissions.length,
      inserted: insertedCount,
      updated: updatedCount,
      spreadsheetName: ss.getName(),
      spreadsheetUrl: ss.getUrl(),
      syncedAt: nowStr
    });

  } catch (error) {
    return responseJSON({
      success: false,
      error: 'Lỗi Google Apps Script: ' + error.toString()
    });
  }
}

function responseJSON(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}`;

export const GoogleSheetsSetupModal: React.FC<GoogleSheetsSetupModalProps> = ({
  isOpen,
  onClose,
  worksheetId,
  onConnectionSuccess,
}) => {
  const [webAppUrl, setWebAppUrl] = useState('');
  const [spreadsheetUrl, setSpreadsheetUrl] = useState('');
  const [spreadsheetName, setSpreadsheetName] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState('');

  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    spreadsheetName?: string;
    spreadsheetUrl?: string;
  } | null>(null);

  const [copiedScript, setCopiedScript] = useState(false);
  const [showScriptDetails, setShowScriptDetails] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Load existing config on open (uses Cloud Firestore + authenticated backend API)
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    getSheetsConfig(worksheetId)
      .then((cfg) => {
        if (!active || !cfg) return;
        if (cfg.webAppUrl) setWebAppUrl(cfg.webAppUrl);
        if (cfg.spreadsheetUrl) setSpreadsheetUrl(cfg.spreadsheetUrl);
        if (cfg.spreadsheetName) setSpreadsheetName(cfg.spreadsheetName);
        if (cfg.lastSyncedAt) setLastSyncedAt(cfg.lastSyncedAt);
      })
      .catch(() => {
        if (!active) return;
        const localUrl = localStorage.getItem('tin_hoc_sheets_webapp_url');
        if (localUrl) setWebAppUrl(localUrl);
      });
    return () => {
      active = false;
    };
  }, [isOpen, worksheetId]);

  if (!isOpen) return null;

  const handleTestConnection = async () => {
    const trimmedUrl = webAppUrl.trim();
    if (!trimmedUrl) {
      setTestResult({
        success: false,
        message: 'Vui lòng dán đường dẫn Web App (kết thúc bằng /exec) trước khi kiểm tra.',
      });
      return;
    }

    if (!trimmedUrl.startsWith('https://script.google.com/macros/s/')) {
      setTestResult({
        success: false,
        message: 'Đường dẫn không đúng định dạng Google Apps Script. URL phải bắt đầu bằng https://script.google.com/macros/s/ và kết thúc bằng /exec',
      });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const data = await testGoogleSheetsConnection(trimmedUrl);
      setTestResult({
        success: true,
        message: data.message || 'Kết nối Google Sheets thành công!',
        spreadsheetName: data.spreadsheetName,
        spreadsheetUrl: data.spreadsheetUrl,
      });
      if (data.spreadsheetUrl) setSpreadsheetUrl(data.spreadsheetUrl);
      if (data.spreadsheetName) setSpreadsheetName(data.spreadsheetName);

      // Save non-sensitive spreadsheet URL config locally for quick UI display
      localStorage.setItem('tin_hoc_sheets_webapp_url', trimmedUrl);
      if (data.spreadsheetUrl) localStorage.setItem('tin_hoc_sheets_url', data.spreadsheetUrl);

      if (onConnectionSuccess) {
        onConnectionSuccess({
          webAppUrl: trimmedUrl,
          spreadsheetUrl: data.spreadsheetUrl,
          spreadsheetName: data.spreadsheetName,
        });
      }
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || 'Kiểm tra kết nối thất bại. Vui lòng kiểm tra lại cấu hình phân quyền "Bất kỳ ai" (Anyone).',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveConfig = async () => {
    const trimmedUrl = webAppUrl.trim();
    if (!trimmedUrl) return;

    try {
      await saveSheetsConfig(worksheetId, {
        webAppUrl: trimmedUrl,
        spreadsheetUrl,
        spreadsheetName,
      });

      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
        onClose();
      }, 1000);
    } catch (err) {
      console.warn('Could not save sheets config:', err);
      onClose();
    }
  };

  const handleCopyScript = () => {
    navigator.clipboard.writeText(APPS_SCRIPT_CODE);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2500);
  };

  const handleDownloadScript = () => {
    const blob = new Blob([APPS_SCRIPT_CODE], { type: 'text/javascript;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'GoogleAppsScript_DongBo_TinHoc.gs';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-60 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto font-sans">
      <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-300 overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-linear-to-r from-emerald-50 via-teal-50 to-sky-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-200 shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-slate-900 text-sm sm:text-base uppercase tracking-tight">
                  KẾT NỐI & ĐỒNG BỘ GOOGLE SHEETS
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase">
                  Tự Động 100%
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium">
                Lưu trữ bảng điểm học sinh an toàn, không trùng lặp, mở xem trực tiếp trên Google Drive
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

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Active Connection Status Card */}
          <div
            className={`p-4 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              webAppUrl && (spreadsheetUrl || testResult?.success)
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                  webAppUrl && (spreadsheetUrl || testResult?.success)
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-500 text-white'
                }`}
              >
                {webAppUrl && (spreadsheetUrl || testResult?.success) ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
              </div>
              <div>
                <p className="font-bold text-sm">
                  {webAppUrl && (spreadsheetUrl || testResult?.success)
                    ? `Đã liên kết Google Sheets: ${spreadsheetName || 'Bảng Điểm Tin Học'}`
                    : 'Chưa kết nối Google Sheets'}
                </p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  {lastSyncedAt
                    ? `Lần đồng bộ gần nhất: ${new Date(lastSyncedAt).toLocaleString('vi-VN')}`
                    : 'Dữ liệu học sinh sẽ được tự động ghi vào trang tính của Thầy.'}
                </p>
              </div>
            </div>

            {spreadsheetUrl && (
              <a
                href={spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-emerald-300 text-emerald-800 font-bold hover:bg-emerald-100 transition-colors shrink-0 shadow-2xs"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở Google Sheet ↗</span>
              </a>
            )}
          </div>

          {/* Web App URL Input Form */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800 flex items-center justify-between">
              <span>Đường dẫn Web App (Google Apps Script Web App URL):</span>
              <span className="text-[11px] text-emerald-700 font-semibold">Kết thúc bằng /exec</span>
            </label>

            <div className="flex items-center gap-2">
              <input
                type="url"
                value={webAppUrl}
                onChange={(e) => setWebAppUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-300 text-xs font-mono text-slate-800 focus:outline-hidden focus:border-emerald-600 focus:bg-white truncate shadow-2xs"
              />

              <button
                type="button"
                onClick={handleTestConnection}
                disabled={isTesting}
                className="px-4 py-2.5 rounded-2xl bg-slate-900 hover:bg-black text-white font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
              >
                {isTesting ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-300" /> : <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
                <span>{isTesting ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-500 italic">
              * Lưu ý an toàn: Đường dẫn này được lưu trực tiếp trong máy chủ ứng dụng của Thầy, không chứa mật khẩu hay khóa riêng tư.
            </p>
          </div>

          {/* Test Result Message Banner */}
          {testResult && (
            <div
              className={`p-3.5 rounded-2xl text-xs flex items-start gap-2.5 animate-in fade-in ${
                testResult.success
                  ? 'bg-emerald-50 border border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border border-rose-300 text-rose-900'
              }`}
            >
              {testResult.success ? (
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <p className="font-bold">{testResult.message}</p>
                {testResult.spreadsheetName && (
                  <p className="text-[11px] text-emerald-800">
                    Tên trang tính: <strong>{testResult.spreadsheetName}</strong>
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 5-STEP SETUP GUIDE (Accordion / Step-by-Step) */}
          <div className="p-4 rounded-3xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-slate-800 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                <span>HƯỚNG DẪN 5 BƯỚC THIẾT LẬP GOOGLE SHEETS (DỄ DÀNG TRONG 1 PHÚT)</span>
              </span>
              <button
                type="button"
                onClick={handleCopyScript}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-bold text-xs transition-colors cursor-pointer shadow-2xs"
              >
                {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-emerald-600" />}
                <span>{copiedScript ? 'Đã sao chép mã!' : 'Sao chép mã Apps Script'}</span>
              </button>
            </div>

            <ol className="text-xs text-slate-700 space-y-2 list-decimal list-inside leading-relaxed">
              <li>
                Mở <strong>Google Drive</strong> của Thầy, tạo một file <strong>Google Sheet mới</strong> (Đặt tên: <em>Bảng Điểm Tin Học - Thầy Nguyễn Ân Nhân</em>).
              </li>
              <li>
                Trên thanh menu của Google Sheet, bấm <strong>Tiện ích mở rộng (Extensions) &gt; Apps Script</strong>.
              </li>
              <li>
                Xóa hết các dòng chữ mẫu, bấm nút <strong>"Sao chép mã Apps Script"</strong> ở góc trên rồi dán vào khung soạn thảo. Sau đó nhấn <strong>Lưu (Ctrl + S)</strong>.
              </li>
              <li>
                Nhấn nút màu xanh <strong>Triển khai (Deploy) &gt; Triển khai mới (New deployment)</strong>:
                <ul className="list-disc list-inside ml-4 mt-1 text-slate-600 space-y-0.5">
                  <li>Chọn loại: <strong>Ứng dụng web (Web app)</strong></li>
                  <li>Thực thi dưới dạng: <strong>Tôi (Me)</strong></li>
                  <li>Ai có quyền truy cập: <strong>Bất kỳ ai (Anyone)</strong> <span className="text-amber-700 font-bold">*(Bắt buộc để hệ thống gửi điểm vào được)*</span></li>
                </ul>
              </li>
              <li>
                Bấm <strong>Triển khai</strong>, xác nhận cấp quyền của Google, rồi sao chép <strong>URL ứng dụng web</strong> (kết thúc bằng <code className="bg-slate-200 px-1 py-0.5 rounded text-[11px]">/exec</code>) và dán vào ô bên trên.
              </li>
            </ol>

            {/* Expandable Code Preview */}
            <div className="pt-1 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowScriptDetails(!showScriptDetails)}
                className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
              >
                <span>{showScriptDetails ? 'Ẩn mã nguồn Google Apps Script' : 'Xem toàn bộ mã nguồn Google Apps Script'}</span>
                {showScriptDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showScriptDetails && (
                <div className="mt-2 relative">
                  <pre className="p-3 bg-slate-900 text-slate-200 rounded-2xl text-[10px] font-mono overflow-x-auto max-h-56 leading-relaxed">
                    {APPS_SCRIPT_CODE}
                  </pre>
                  <div className="absolute top-2 right-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyScript}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedScript ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedScript ? 'Đã sao chép' : 'Sao chép'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadScript}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                      title="Tải file .gs về máy tính"
                    >
                      <Download className="w-3 h-3" />
                      <span>Tải file .gs</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-[11px] text-slate-500 font-medium">
            Mỗi lần học sinh nộp bài, hệ thống sẽ tự động cập nhật dòng dữ liệu tương ứng.
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-xs cursor-pointer transition-colors"
            >
              Đóng
            </button>

            <button
              type="button"
              onClick={handleSaveConfig}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-300 cursor-pointer transition-all flex items-center gap-1.5"
            >
              {saveSuccess ? <Check className="w-4 h-4 text-white" /> : <CheckCircle className="w-4 h-4 text-emerald-200" />}
              <span>{saveSuccess ? 'Đã lưu cấu hình!' : 'Lưu & Sử dụng'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
