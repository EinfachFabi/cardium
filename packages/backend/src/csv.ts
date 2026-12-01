import { isValidEmail, type Contact, type ContactInput } from '@cardium/shared';

export type CsvFormat = 'cardium' | 'google';

export interface ParsedCsvContact {
  uuid?: string;
  input: ContactInput;
  tagNames: string[];
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, ''); // Strip UTF-8 BOM

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell);
        currentCell = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        currentRow.push(currentCell);
        if (currentRow.some((cell) => cell.trim() !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = '';
      } else if (ch === '\n') {
        currentRow.push(currentCell);
        if (currentRow.some((cell) => cell.trim() !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  currentRow.push(currentCell);
  if (currentRow.some((cell) => cell.trim() !== '')) {
    rows.push(currentRow);
  }

  return rows;
}

const CARDIUM_HEADERS = [
  'uuid',
  'first_name',
  'middle_name',
  'last_name',
  'birthday',
  'email_private',
  'email_work',
  'phone_home',
  'phone_work',
  'phone_mobile',
  'street',
  'house_number',
  'postal_code',
  'city',
  'tags',
  'notes',
];

const GOOGLE_HEADERS = [
  'First Name',
  'Middle Name',
  'Last Name',
  'Birthday',
  'Notes',
  'Labels',
  'E-mail 1 - Label',
  'E-mail 1 - Value',
  'E-mail 2 - Label',
  'E-mail 2 - Value',
  'Phone 1 - Label',
  'Phone 1 - Value',
  'Phone 2 - Label',
  'Phone 2 - Value',
  'Phone 3 - Label',
  'Phone 3 - Value',
  'Address 1 - Type',
  'Address 1 - Street',
  'Address 1 - City',
  'Address 1 - Postal Code',
];

export function serializeContactsToCsv(contacts: Contact[], format: CsvFormat = 'cardium'): string {
  if (format === 'google') {
    const lines = [GOOGLE_HEADERS.map(escapeCsvCell).join(',')];
    for (const c of contacts) {
      const streetCombined = [c.street, c.house_number].filter(Boolean).join(' ');
      const labels = c.tags.map((t) => t.name).join(' ::: ');
      const row = [
        c.first_name,
        c.middle_name,
        c.last_name,
        c.birthday,
        c.notes,
        labels,
        c.email_private ? 'Home' : '',
        c.email_private,
        c.email_work ? 'Work' : '',
        c.email_work,
        c.phone_mobile ? 'Mobile' : '',
        c.phone_mobile,
        c.phone_home ? 'Home' : '',
        c.phone_home,
        c.phone_work ? 'Work' : '',
        c.phone_work,
        streetCombined || c.city || c.postal_code ? 'Home' : '',
        streetCombined,
        c.city,
        c.postal_code,
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  const lines = [CARDIUM_HEADERS.map(escapeCsvCell).join(',')];
  for (const c of contacts) {
    const row = [
      c.uuid,
      c.first_name,
      c.middle_name,
      c.last_name,
      c.birthday,
      c.email_private,
      c.email_work,
      c.phone_home,
      c.phone_work,
      c.phone_mobile,
      c.street,
      c.house_number,
      c.postal_code,
      c.city,
      c.tags.map((t) => t.name).join('; '),
      c.notes,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

function splitStreetLine(streetLine: string): { street: string; house_number: string } {
  const trimmed = streetLine.trim();
  if (!trimmed) return { street: '', house_number: '' };
  const trailing = trimmed.match(/^(.+?)\s+(\d+[a-zA-Z0-9\-\/]*)$/);
  if (trailing) {
    return { street: trailing[1].trim(), house_number: trailing[2].trim() };
  }
  return { street: trimmed, house_number: '' };
}

export function parseContactsFromCsv(csvText: string): ParsedCsvContact[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headerRow = rows[0].map((h) => h.trim());
  const headerLower = headerRow.map((h) => h.toLowerCase());

  const getCell = (row: string[], ...candidates: string[]): string => {
    for (const candidate of candidates) {
      const idx = headerLower.indexOf(candidate.toLowerCase());
      if (idx !== -1 && idx < row.length) {
        return (row[idx] ?? '').trim();
      }
    }
    return '';
  };

  const isGoogleFormat =
    headerLower.includes('given name') ||
    (headerLower.includes('first name') &&
      (headerLower.includes('phone 1 - value') || headerLower.includes('labels') || headerLower.includes('group membership')));

  const results: ParsedCsvContact[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];

    if (isGoogleFormat) {
      const firstName = getCell(row, 'First Name', 'Given Name');
      const middleName = getCell(row, 'Middle Name', 'Additional Name');
      const lastName = getCell(row, 'Last Name', 'Family Name');
      if (!firstName && !lastName) continue;

      const birthdayRaw = getCell(row, 'Birthday');
      const birthday = /^\d{4}-\d{2}-\d{2}$/.test(birthdayRaw) || /^--\d{2}-\d{2}$/.test(birthdayRaw)
        ? birthdayRaw
        : '';
      const notes = getCell(row, 'Notes');

      let emailPrivate = '';
      let emailWork = '';
      for (let e = 1; e <= 3; e++) {
        const label = getCell(row, `E-mail ${e} - Label`, `E-mail ${e} - Type`).toLowerCase();
        const rawVal = getCell(row, `E-mail ${e} - Value`);
        if (!rawVal) continue;
        const val = rawVal.split(':::')[0].trim();
        if (!isValidEmail(val)) continue;
        if (label.includes('work')) {
          if (!emailWork) emailWork = val;
          else if (!emailPrivate) emailPrivate = val;
        } else if (label.includes('home') || label.includes('private')) {
          if (!emailPrivate) emailPrivate = val;
          else if (!emailWork) emailWork = val;
        } else {
          if (!emailPrivate) emailPrivate = val;
          else if (!emailWork) emailWork = val;
        }
      }

      let phoneHome = '';
      let phoneWork = '';
      let phoneMobile = '';

      for (let p = 1; p <= 4; p++) {
        const label = getCell(row, `Phone ${p} - Label`, `Phone ${p} - Type`).toLowerCase();
        const rawVal = getCell(row, `Phone ${p} - Value`);
        if (!rawVal) continue;
        // Google sometimes joins numbers with " ::: "
        const val = rawVal.split(':::')[0].trim();
        if (label.includes('mobile') || label.includes('cell')) {
          if (!phoneMobile) phoneMobile = val;
        } else if (label.includes('work')) {
          if (!phoneWork) phoneWork = val;
        } else if (label.includes('home')) {
          if (!phoneHome) phoneHome = val;
        } else {
          if (!phoneMobile) phoneMobile = val;
          else if (!phoneHome) phoneHome = val;
          else if (!phoneWork) phoneWork = val;
        }
      }

      const rawStreet = getCell(row, 'Address 1 - Street');
      const { street, house_number } = splitStreetLine(rawStreet);
      const city = getCell(row, 'Address 1 - City');
      const postalCode = getCell(row, 'Address 1 - Postal Code');

      const rawLabels = getCell(row, 'Labels', 'Group Membership');
      const tagNames = rawLabels
        .split(/:::|;|,/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('* ')); // Ignore Google system "* myContacts"

      results.push({
        tagNames,
        input: {
          first_name: firstName,
          middle_name: middleName,
          last_name: lastName,
          birthday,
          email_private: emailPrivate,
          email_work: emailWork,
          phone_home: phoneHome,
          phone_work: phoneWork,
          phone_mobile: phoneMobile,
          street,
          house_number,
          postal_code: postalCode,
          city,
          notes,
        },
      });
    } else {
      const uuidRaw = getCell(row, 'uuid', 'id');
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuidRaw)
        ? uuidRaw.toLowerCase()
        : undefined;

      const firstName = getCell(row, 'first_name', 'first name', 'vorname', 'given name');
      const middleName = getCell(row, 'middle_name', 'middle name', 'zweitname');
      const lastName = getCell(row, 'last_name', 'last name', 'nachname', 'family name');

      if (!firstName && !lastName) continue;

      const birthdayRaw = getCell(row, 'birthday', 'geburtstag');
      const birthday = /^\d{4}-\d{2}-\d{2}$/.test(birthdayRaw) || /^--\d{2}-\d{2}$/.test(birthdayRaw)
        ? birthdayRaw
        : '';

      const rawEmailPrivate = getCell(
        row,
        'email_private',
        'email',
        'e-mail',
        'private email',
        'home email',
        'e-mail privat',
      );
      const emailPrivate = isValidEmail(rawEmailPrivate) ? rawEmailPrivate : '';
      const rawEmailWork = getCell(
        row,
        'email_work',
        'work email',
        'business email',
        'e-mail geschäftlich',
      );
      const emailWork = isValidEmail(rawEmailWork) ? rawEmailWork : '';
      const phoneHome = getCell(row, 'phone_home', 'home phone', 'phone', 'telefon');
      const phoneWork = getCell(row, 'phone_work', 'work phone', 'business phone');
      const phoneMobile = getCell(row, 'phone_mobile', 'mobile phone', 'mobile', 'mobil');

      let street = getCell(row, 'street', 'straße', 'strasse', 'address');
      let houseNumber = getCell(row, 'house_number', 'house number', 'hausnummer');
      if (street && !houseNumber) {
        const split = splitStreetLine(street);
        street = split.street;
        houseNumber = split.house_number;
      }

      const postalCode = getCell(row, 'postal_code', 'postal code', 'zip', 'plz');
      const city = getCell(row, 'city', 'wohnort', 'ort', 'town');
      const notes = getCell(row, 'notes', 'notizen', 'note');

      const rawTags = getCell(row, 'tags', 'categories', 'labels');
      const tagNames = rawTags
        .split(/[;,]/)
        .map((t) => t.trim())
        .filter(Boolean);

      results.push({
        uuid,
        tagNames,
        input: {
          first_name: firstName,
          middle_name: middleName,
          last_name: lastName,
          birthday,
          email_private: emailPrivate,
          email_work: emailWork,
          phone_home: phoneHome,
          phone_work: phoneWork,
          phone_mobile: phoneMobile,
          street,
          house_number: houseNumber,
          postal_code: postalCode,
          city,
          notes,
        },
      });
    }
  }

  return results;
}
