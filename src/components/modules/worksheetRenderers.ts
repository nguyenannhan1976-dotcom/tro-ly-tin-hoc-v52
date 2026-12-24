import { getSchoolYear } from '../../utils/schoolYear';
import { Worksheet, WorksheetExercise } from '../../types';
import {
  asCleanString,
  extractStructuredContentText,
  getEffectiveQuestionText,
  normalizeMatchingPairs,
  normalizeStringArray,
} from '../../services/worksheetValidator';

/**
 * Generates clean, standard A4 HTML for isolated printing and PDF generation.
 * Follows exact Ministry of Education & Primary School standards:
 * - Header: TRƯỜNG TIỂU HỌC LẠC LONG QUÂN
 *           PHIẾU HỌC TẬP MÔN TIN HỌC – LỚP ...
 *           Bài ...: Tên bài học
 *           Họ và tên: ........................................ Lớp: ............
 * - Numbered: Câu 1:, Câu 2:, Câu 3:...
 * - Two-column table for matching exercises
 * - Clean options for multiple choice
 * - Structured task & rubric table for practice
 * - NO technical annotations (no source citations, no cognitive levels, no YCCĐ) on student sheet.
 */
export function renderWorksheetPrintHtml(
  worksheet: Worksheet,
  schoolName: string = 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
  teacherName: string = 'Nguyễn Ân Nhân',
  showAnswerKey: boolean = false
): string {
  const gradeNum = (worksheet.grade || 'Lớp 3').replace(/[^0-9]/g, '') || '3';
  const cleanLesson = (worksheet.lessonTitle || 'Bài học Tin học').trim();

  const exercisesHtml = (worksheet.exercises || [])
    .map((ex, idx) => {
      const qNum = idx + 1;
      const cleanTitle = asCleanString(ex.title).replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim();
      const questionPrompt = getEffectiveQuestionText(ex, cleanLesson);
      const safeContent = extractStructuredContentText(ex.content, ex.type);

      // Render content by format
      let bodyHtml = '';

      if (ex.type === 'multiple_choice') {
        const options = normalizeStringArray(ex.options);
        if (options.length < 4) {
          bodyHtml = `<div style="font-size: 11pt; color: #b91c1c;">[Câu hỏi trắc nghiệm thiếu phương án lựa chọn]</div>`;
        } else {

        bodyHtml = `
          <div style="font-size: 11pt; font-weight: 600; margin-bottom: 6pt; color: #0f172a;">
            ${questionPrompt}
          </div>
          <table style="width: 100%; border-collapse: collapse; margin-top: 4pt; margin-bottom: 4pt;">
            <tr>
              <td style="width: 50%; padding: 4pt 8pt; vertical-align: top; font-size: 11pt;">
                <strong>(A)</strong> ${asCleanString(options[0]).replace(/^[A-D][\.\:\)\-]\s*/i, '')}
              </td>
              <td style="width: 50%; padding: 4pt 8pt; vertical-align: top; font-size: 11pt;">
                <strong>(B)</strong> ${asCleanString(options[1]).replace(/^[A-D][\.\:\)\-]\s*/i, '')}
              </td>
            </tr>
            <tr>
              <td style="width: 50%; padding: 4pt 8pt; vertical-align: top; font-size: 11pt;">
                <strong>(C)</strong> ${asCleanString(options[2]).replace(/^[A-D][\.\:\)\-]\s*/i, '')}
              </td>
              <td style="width: 50%; padding: 4pt 8pt; vertical-align: top; font-size: 11pt;">
                <strong>(D)</strong> ${asCleanString(options[3]).replace(/^[A-D][\.\:\)\-]\s*/i, '')}
              </td>
            </tr>
          </table>
        `;
        }
      } else if (ex.type === 'true_false') {
        bodyHtml = `
          <div style="font-size: 11pt; font-weight: 600; margin-bottom: 6pt; color: #0f172a;">
            ${questionPrompt}
          </div>
          <div style="margin: 6pt 0 6pt 16pt; font-size: 11pt; font-weight: bold; color: #1e293b;">
            <span style="display: inline-block; border: 1px solid #475569; border-radius: 3pt; padding: 3pt 10pt; margin-right: 24pt;">
              [&nbsp;&nbsp;&nbsp;&nbsp;] &nbsp; ĐÚNG
            </span>
            <span style="display: inline-block; border: 1px solid #475569; border-radius: 3pt; padding: 3pt 10pt;">
              [&nbsp;&nbsp;&nbsp;&nbsp;] &nbsp; SAI
            </span>
          </div>
        `;
      } else if (ex.type === 'matching') {
        const pairs = normalizeMatchingPairs(ex.matchingPairs);
        if (pairs.length < 2) {
          bodyHtml = `<div style="font-size: 11pt; color: #b91c1c;">[Câu hỏi nối cặp thiếu dữ liệu Cột A / Cột B]</div>`;
        } else {

        bodyHtml = `
          <table style="width: 100%; border-collapse: collapse; margin-top: 6pt; margin-bottom: 8pt; font-size: 11pt;">
            <thead>
              <tr style="background-color: #f1f5f9;">
                <th style="width: 50%; border: 1px solid #94a3b8; padding: 6pt 8pt; text-align: left; font-weight: bold; color: #0f172a;">
                  ${asCleanString(ex.columnALabel) || 'Cột A (Khái niệm / Tên đối tượng)'}
                </th>
                <th style="width: 50%; border: 1px solid #94a3b8; padding: 6pt 8pt; text-align: left; font-weight: bold; color: #0f172a;">
                  ${asCleanString(ex.columnBLabel) || 'Cột B (Ý nghĩa / Mô tả tương ứng)'}
                </th>
              </tr>
            </thead>
            <tbody>
              ${pairs
                .map(
                  (p) => `
                <tr>
                  <td style="width: 50%; border: 1px solid #cbd5e1; padding: 6pt 8pt; vertical-align: top;">
                    <strong>${p[0]}</strong>
                  </td>
                  <td style="width: 50%; border: 1px solid #cbd5e1; padding: 6pt 8pt; vertical-align: top;">
                    ${p[1]}
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
          <div style="font-size: 10.5pt; font-weight: bold; color: #334155; margin-top: 4pt; margin-bottom: 4pt;">
            Ghi đáp án nối: ${pairs.map((_, pIdx) => `${pIdx + 1} - .......`).join('&nbsp;&nbsp;&nbsp;|&nbsp;&nbsp;&nbsp;')}
          </div>
        `;
        }
      } else if (ex.type === 'fill_in_blank') {
        const wb = normalizeStringArray(ex.wordBank, true);
        const wordBankHtml = wb.length > 0
          ? `<div style="background-color: #f8fafc; border: 1px dashed #64748b; border-radius: 4pt; padding: 6pt 10pt; font-size: 10.5pt; margin-bottom: 8pt;">
              <strong>Từ gợi ý điền:</strong> [ ${wb.join(' &nbsp;•&nbsp; ')} ]
            </div>`
          : '';

        bodyHtml = `
          ${wordBankHtml}
          <div style="font-size: 11pt; line-height: 1.8; white-space: pre-line; color: #0f172a;">
            ${safeContent || questionPrompt}
          </div>
        `;
      } else if (ex.type === 'ordering') {
        const items = normalizeStringArray(ex.orderingItems);
        if (items.length < 3) {
          bodyHtml = `<div style="font-size: 11pt; color: #b91c1c;">[Câu hỏi sắp xếp thiếu danh sách các bước]</div>`;
        } else {

        bodyHtml = `
          <div style="font-size: 11pt; margin-bottom: 6pt;">
            ${items
              .map(
                (item) => `
              <div style="margin-bottom: 4pt; padding: 3pt 0;">
                <span style="display: inline-block; width: 22pt; height: 16pt; border: 1px solid #475569; text-align: center; vertical-align: middle; margin-right: 6pt; border-radius: 2pt;"></span>
                <span>${item}</span>
              </div>
            `
              )
              .join('')}
          </div>
          <div style="font-size: 10.5pt; font-weight: bold; color: #334155; margin-top: 4pt;">
            Thứ tự các bước đúng: ...... ➔ ...... ➔ ...... ➔ ......
          </div>
        `;
        }
      } else if (ex.type === 'practice_task') {
        const rawSteps = normalizeStringArray(ex.practiceTaskDetails?.steps ?? ex.practiceSteps);
        const details = {
          taskName: asCleanString(ex.practiceTaskDetails?.taskName) || cleanTitle || 'Nhiệm vụ thực hành trên máy vi tính',
          steps: rawSteps,
          expectedProduct: asCleanString(ex.practiceTaskDetails?.expectedProduct) || 'Sản phẩm hoàn thành đúng yêu cầu.',
          rubric: asCleanString(ex.practiceTaskDetails?.rubric) || 'Thực hiện đúng thao tác và yêu cầu bài học.',
        };

        bodyHtml = `
          <div style="border: 1px solid #cbd5e1; border-radius: 6pt; padding: 8pt 10pt; background-color: #f8fafc; margin-top: 4pt; font-size: 11pt;">
            <div style="font-weight: bold; color: #0f766e; margin-bottom: 4pt;">
              💻 NHIỆM VỤ: ${details.taskName}
            </div>
            <div style="margin-bottom: 6pt;">
              <strong>Các bước thực hiện trên máy tính:</strong>
              <div style="margin-left: 10pt; margin-top: 3pt;">
                ${details.steps.map((st) => `<div style="margin-bottom: 3pt;">[ &nbsp; ] &nbsp; ${st}</div>`).join('')}
              </div>
            </div>
            <div style="font-size: 10.5pt; border-top: 1px dashed #cbd5e1; padding-top: 4pt; color: #334155;">
              <strong>Sản phẩm cần hoàn thành:</strong> ${details.expectedProduct}<br/>
              <strong>Tiêu chí đánh giá của Thầy/Cô:</strong> ${details.rubric}
            </div>
          </div>
        `;
      } else {
        // short_answer or generic
        bodyHtml = `
          <div style="font-size: 11pt; font-weight: 600; margin-bottom: 6pt; color: #0f172a;">
            ${safeContent || questionPrompt}
          </div>
          <div style="margin-top: 6pt;">
            ${Array.from({ length: Math.min(ex.answerAreaLines || 3, 4) })
              .map(() => `<div style="border-bottom: 1px dotted #94a3b8; height: 20pt; margin-bottom: 4pt;"></div>`)
              .join('')}
          </div>
        `;
      }

      // Teacher Answer Key Box (Only rendered if showAnswerKey is TRUE)
      const answerKeyHtml = showAnswerKey && ex.teacherAnswerKey
        ? `
          <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 4pt; padding: 6pt 8pt; font-size: 10.5pt; color: #92400e; margin-top: 6pt;">
            <strong>🎯 ĐÁP ÁN & HƯỚNG DẪN CHẤM:</strong> ${ex.teacherAnswerKey}
          </div>
        `
        : '';

      const extensionTag = ex.isExtension
        ? ` <span style="font-size: 9.5pt; color: #b45309; background-color: #fef3c7; border: 1px solid #f59e0b; padding: 1pt 5pt; border-radius: 3pt; margin-left: 4pt;">[Câu hỏi vận dụng mở rộng]</span>`
        : '';

      return `
        <div style="margin-bottom: 14pt; page-break-inside: avoid;">
          <div style="font-weight: bold; font-size: 12pt; color: #0f172a; margin-bottom: 2pt;">
            Câu ${qNum}: ${cleanTitle || 'Bài tập'}${extensionTag}
          </div>
          <div style="font-style: italic; font-size: 10.5pt; color: #475569; margin-bottom: 5pt;">
            Yêu cầu: ${ex.instruction}
          </div>
          ${bodyHtml}
          ${answerKeyHtml}
        </div>
      `;
    })
    .join('');

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${cleanLesson} - Phiếu Học Tập Tin Học Lớp ${gradeNum}</title>
      <style>
        @page { size: A4 portrait; margin: 15mm 20mm 15mm 20mm; }
        body {
          font-family: 'Times New Roman', 'Liberation Serif', serif;
          font-size: 12pt;
          line-height: 1.35;
          color: #0f172a;
          margin: 0;
          padding: 0;
          background: #ffffff;
        }
        .header-tbl { width: 100%; border-collapse: collapse; margin-bottom: 8pt; }
        .header-tbl td { vertical-align: top; }
        .school-name { font-size: 11pt; font-weight: bold; text-transform: uppercase; }
        .department { font-size: 9.5pt; color: #334155; font-weight: bold; }
        .sub-header { font-size: 10.5pt; font-weight: bold; text-align: right; color: #0f766e; text-transform: uppercase; }
        .school-year { font-size: 9.5pt; text-align: right; color: #64748b; }
        .title-block { text-align: center; margin: 6pt 0 10pt 0; }
        .title-block h1 { font-size: 15pt; font-weight: 900; margin: 0; text-transform: uppercase; letter-spacing: 0.5px; }
        .title-block h2 { font-size: 12.5pt; font-weight: bold; color: #0f766e; margin: 3pt 0 0 0; }
        .student-info-tbl { width: 100%; border-collapse: collapse; border-top: 1px dashed #64748b; padding-top: 6pt; margin-bottom: 12pt; font-size: 11pt; }
        .eval-box { width: 100%; border-collapse: collapse; margin-top: 14pt; border-top: 1px solid #94a3b8; padding-top: 8pt; page-break-inside: avoid; }
      </style>
    </head>
    <body>
      <table class="header-tbl">
        <tr>
          <td style="width: 60%;">
            <div class="school-name">${schoolName.toUpperCase()}</div>
            <div class="department">TỔ CHUYÊN MÔN TIN HỌC TIỂU HỌC</div>
          </td>
          <td style="width: 40%;">
            <div class="sub-header">${worksheet.studentType.toUpperCase()}</div>
            <div class="school-year">Năm học ${getSchoolYear(worksheet.createdAt)}</div>
          </td>
        </tr>
      </table>

      <div class="title-block">
        <h1>PHIẾU HỌC TẬP MÔN TIN HỌC – LỚP ${gradeNum}</h1>
        <h2>${cleanLesson}</h2>
      </div>

      <table class="student-info-tbl">
        <tr>
          <td style="width: 60%; padding: 4pt 0;">Họ và tên: ............................................................................</td>
          <td style="width: 40%; text-align: right; padding: 4pt 0;">Lớp: ${gradeNum}/..... &nbsp;•&nbsp; Máy số: ............</td>
        </tr>
      </table>

      ${exercisesHtml}

      ${
        worksheet.bonusStarChallenge
          ? `<div style="background-color: #fef9c3; border: 1px solid #facc15; border-radius: 4pt; padding: 6pt 8pt; font-size: 10.5pt; font-weight: bold; margin-bottom: 12pt; page-break-inside: avoid;">
              ⭐ THỬ THÁCH SAO VÀNG: ${worksheet.bonusStarChallenge}
            </div>`
          : ''
      }

      <table class="eval-box">
        <tr>
          <td style="width: 55%; vertical-align: top; font-size: 10.5pt;">
            <strong>Đánh giá của Thầy/Cô giáo (Thông tư 27):</strong><br/>
            ⭐⭐⭐ Hoàn thành tốt &nbsp;•&nbsp; ⭐⭐ Hoàn thành &nbsp;•&nbsp; ⭐ Cần cố gắng<br/>
            Lời phê: ................................................................................................
          </td>
          <td style="width: 45%; text-align: center; vertical-align: top; font-size: 10.5pt;">
            <strong>GIÁO VIÊN BỘ MÔN</strong><br/>
            <span style="font-size: 9.5pt; color: #64748b;">(Ký và ghi rõ họ tên)</span><br/><br/><br/>
            <strong>${teacherName}</strong>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

/**
 * Generates Microsoft Word document (.doc) HTML export
 */
export function renderWorksheetWordHtml(
  worksheet: Worksheet,
  schoolName: string = 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
  teacherName: string = 'Nguyễn Ân Nhân',
  showAnswerKey: boolean = false
): string {
  const content = renderWorksheetPrintHtml(worksheet, schoolName, teacherName, showAnswerKey);
  return `
    <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head>
      <meta charset="utf-8">
      <title>${worksheet.lessonTitle}</title>
      <!--[if gte mso 9]>
      <xml>
        <w:WordDocument>
          <w:View>Print</w:View>
          <w:Zoom>100</w:Zoom>
          <w:DoNotOptimizeForBrowser/>
        </w:WordDocument>
      </xml>
      <![endif]-->
      <style>
        @page Section1 { size: 595.3pt 841.9pt; margin: 42.5pt 56.7pt 42.5pt 56.7pt; mso-header-margin: 35.4pt; mso-footer-margin: 35.4pt; }
        div.Section1 { page: Section1; }
      </style>
    </head>
    <body style="font-family: 'Times New Roman', serif;">
      <div class="Section1">
        ${content}
      </div>
    </body>
    </html>
  `;
}
