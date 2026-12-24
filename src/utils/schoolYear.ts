/** Năm học theo múi giờ Việt Nam; quy ước bắt đầu từ tháng 9.
 * Giữ nguyên năm học hợp lệ đã lưu; nếu thiếu thì suy ra từ ngày tạo.
 */
export function getSchoolYear(createdAt?: string | Date | null, explicit?: string | null, now: Date = new Date()): string {
  const value = String(explicit || '').trim();
  const match = /^(\d{4})\s*[-–]\s*(\d{4})$/.exec(value);
  if (match && Number(match[2]) === Number(match[1]) + 1) return match[1] + ' - ' + match[2];
  const date = createdAt ? new Date(createdAt) : now;
  const valid = Number.isNaN(date.getTime()) ? now : date;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: 'numeric' }).formatToParts(valid);
  const year = Number(parts.find(p => p.type === 'year')?.value);
  const month = Number(parts.find(p => p.type === 'month')?.value);
  const startYear = month >= 9 ? year : year - 1;
  return startYear + ' - ' + (startYear + 1);
}
