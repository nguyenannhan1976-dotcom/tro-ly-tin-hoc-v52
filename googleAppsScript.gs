/**
 * TRỢ LÝ GIÁO VIÊN TIN HỌC TIỂU HỌC - GOOGLE APPS SCRIPT ĐỒNG BỘ BẢNG ĐIỂM
 * Bản quyền: Thầy Nguyễn Ân Nhân - Trường Tiểu học Lạc Long Quân
 * 
 * HƯỚNG DẪN 5 BƯỚC THIẾT LẬP:
 * 1. Mở file Google Sheet Thầy muốn lưu bảng điểm trên Google Drive.
 * 2. Chọn menu: Tiện ích mở rộng (Extensions) > Apps Script.
 * 3. Xóa sạch mã mặc định, dán toàn bộ mã này vào và bấm icon Lưu (Ctrl+S).
 * 4. Bấm nút màu xanh "Triển khai" (Deploy) ở góc trên bên phải > "Triển khai mới" (New deployment).
 * 5. Chọn loại "Ứng dụng web" (Web app):
 *    - Mô tả: Đồng bộ bảng điểm Tin học Tiểu học
 *    - Thực thi dưới dạng (Execute as): "Tôi" (Me - tài khoản Google của Thầy)
 *    - Ai có quyền truy cập (Who has access): "Bất kỳ ai" (Anyone)
 * 6. Bấm "Triển khai", cấp quyền khi Google hỏi, rồi sao chép URL ứng dụng web (kết thúc bằng /exec).
 * 7. Dán URL vào ứng dụng Trợ lý giáo viên > Bấm "Kiểm tra kết nối" > Hoàn tất!
 */

const SHEET_NAME = 'Bảng Điểm Tin Học';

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

    let sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_NAME);
    }

    // Định nghĩa tiêu đề 17 cột dữ liệu chuẩn
    const headers = [
      'Mã bài nộp (ID)',
      'Khối lớp',
      'Tên lớp',
      'Tên bài học',
      'Tên phiếu học tập',
      'Họ và tên học sinh',
      'Số máy tính',
      'Thời gian nộp bài',
      'Số câu đúng',
      'Số câu sai',
      'Điểm số (Thang 10)',
      'Đánh giá (TT27)',
      'Số sao khen',
      'Trạng thái chấm bài',
      'Nhận xét của giáo viên',
      'Chi tiết câu trả lời',
      'Thời điểm đồng bộ'
    ];

    // Tạo tiêu đề nếu trang tính chưa có
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(headers);
      const headerRange = sheet.getRange(1, 1, 1, headers.length);
      headerRange.setFontWeight('bold');
      headerRange.setBackground('#0f766e'); // Xanh ngọc chuyên môn
      headerRange.setFontColor('#ffffff');
      headerRange.setHorizontalAlignment('center');
      headerRange.setVerticalAlignment('middle');
      sheet.setRowHeight(1, 35);
      sheet.setFrozenRows(1);
    }

    // Đọc danh sách ID bài nộp đã có ở Cột A để TRÁNH TRÙNG LẶP
    const lastRow = sheet.getLastRow();
    const existingIds = {};
    if (lastRow > 1) {
      const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      idValues.forEach((row, idx) => {
        const id = String(row[0]).trim();
        if (id) {
          existingIds[id] = idx + 2; // Số dòng thực tế (1-indexed)
        }
      });
    }

    let insertedCount = 0;
    let updatedCount = 0;
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss');

    submissions.forEach(sub => {
      const subId = String(sub.submissionId || sub.id || '').trim();
      if (!subId) return;

      // Chuẩn hóa tên lớp sang định dạng mới: Lớp 3/1, 3/2, 4/1, 5/1...
      let normalizedClass = String(sub.className || '').trim();
      const legacyMatch = normalizedClass.match(/^(?:Lớp\s*)?([345])\s*[A-Za-z\/._-]\s*([1-9])$/i);
      if (legacyMatch) {
        normalizedClass = 'Lớp ' + legacyMatch[1] + '/' + legacyMatch[2];
      } else if (normalizedClass && !normalizedClass.toLowerCase().startsWith('lớp')) {
        normalizedClass = 'Lớp ' + normalizedClass;
      }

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
        sub.score !== undefined ? sub.score : 0,
        sub.tt27Rating || '',
        sub.stars ? (sub.stars + ' ⭐') : '',
        sub.status || 'Đã đánh giá',
        sub.teacherComment || '',
        sub.answersSummary || '',
        nowStr
      ];

      if (existingIds[subId]) {
        // Cập nhật lại dòng cũ - Tuyệt đối không tạo bản sao trùng lặp
        const rowIdx = existingIds[subId];
        sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
        updatedCount++;
      } else {
        // Thêm bài nộp mới vào cuối bảng
        sheet.appendRow(rowData);
        existingIds[subId] = sheet.getLastRow();
        insertedCount++;
      }
    });

    // Căn giữa một số cột như Mã, Lớp, Máy, Điểm
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 2, sheet.getLastRow() - 1, 2).setHorizontalAlignment('center'); // Khối, Lớp
      sheet.getRange(2, 7, sheet.getLastRow() - 1, 1).setHorizontalAlignment('center'); // Số máy
      sheet.getRange(2, 9, sheet.getLastRow() - 1, 5).setHorizontalAlignment('center'); // Đúng, Sai, Điểm, TT27, Sao
    }

    return responseJSON({
      success: true,
      message: 'Đồng bộ Google Sheets thành công!',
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
}
