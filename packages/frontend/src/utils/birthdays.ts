export interface BirthdayInfo {
  month: number;
  day: number;
  birthYear: number | null;
  daysUntil: number;
  turningAge: number | null;
  nextDate: Date;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Computes the next upcoming birthday date, days remaining, and turning age
 * for a contact birthday string (`YYYY-MM-DD` or `--MM-DD`).
 */
export function getBirthdayInfo(birthday: string, now = new Date()): BirthdayInfo | null {
  if (!birthday) return null;
  const full = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const partial = birthday.match(/^--(\d{2})-(\d{2})$/);
  if (!full && !partial) return null;

  const birthYear = full ? Number(full[1]) : null;
  const month = Number(full ? full[2] : partial![1]);
  const day = Number(full ? full[3] : partial![2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const resolveForYear = (year: number): Date => {
    const resolvedDay = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
    return new Date(year, month - 1, resolvedDay);
  };

  let targetYear = today.getFullYear();
  let nextDate = resolveForYear(targetYear);
  if (nextDate.getTime() < today.getTime()) {
    targetYear += 1;
    nextDate = resolveForYear(targetYear);
  }

  const msPerDay = 24 * 60 * 60 * 1000;
  const daysUntil = Math.round((nextDate.getTime() - today.getTime()) / msPerDay);
  const turningAge =
    birthYear !== null && targetYear - birthYear >= 0 && targetYear - birthYear < 150
      ? targetYear - birthYear
      : null;

  return { month, day, birthYear, daysUntil, turningAge, nextDate };
}
