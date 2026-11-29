import type { Contact } from '@cardium/shared';

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatDtstamp(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/**
 * Generates an RFC 5545 iCalendar (.ics) feed containing yearly recurring all-day
 * birthday events for all contacts with a valid birthday (`YYYY-MM-DD` or `--MM-DD`).
 */
export function serializeBirthdaysToIcs(contacts: Contact[]): string {
  const dtstamp = formatDtstamp();
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cardium Address Book//Birthdays//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Cardium Birthdays',
  ];

  for (const contact of contacts) {
    if (!contact.birthday) continue;
    const fullMatch = contact.birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const noYearMatch = contact.birthday.match(/^--(\d{2})-(\d{2})$/);
    if (!fullMatch && !noYearMatch) continue;

    const birthYear = fullMatch ? fullMatch[1] : null;
    const startYear = birthYear ?? '2000'; // 2000 is a leap year, so --02-29 stays valid
    const mm = fullMatch ? fullMatch[2] : noYearMatch![1];
    const dd = fullMatch ? fullMatch[3] : noYearMatch![2];

    const fullName =
      [contact.first_name, contact.middle_name, contact.last_name].filter(Boolean).join(' ') || 'Unnamed Contact';
    const summary = birthYear ? `🎂 ${fullName} (${birthYear})` : `🎂 ${fullName}`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:cardium-birthday-${contact.uuid}@cardium.local`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startYear}${mm}${dd}`);
    lines.push('RRULE:FREQ=YEARLY');
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
