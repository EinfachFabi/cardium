import { isValidEmail, MAX_PHOTO_DATA_URL_LENGTH, type Contact, type ContactInput } from '@cardium/shared';

export interface ParsedVCardContact {
  uuid?: string;
  input: ContactInput;
  tagNames: string[];
}

function foldVCardLine(line: string, maxLen = 74): string {
  if (line.length <= maxLen) return line;
  const chunks: string[] = [line.slice(0, maxLen)];
  for (let i = maxLen; i < line.length; i += maxLen - 1) {
    chunks.push(' ' + line.slice(i, i + maxLen - 1));
  }
  return chunks.join('\r\n');
}

function escapeVCardValue(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeVCardValue(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function decodeQuotedPrintableUtf8(input: string): string {
  const bytes: number[] = [];
  let i = 0;
  while (i < input.length) {
    if (input[i] === '=' && i + 2 < input.length && /^[0-9A-Fa-f]{2}$/.test(input.slice(i + 1, i + 3))) {
      bytes.push(parseInt(input.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      const encoded = Buffer.from(input[i], 'utf8');
      for (const b of encoded) bytes.push(b);
      i++;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function unfoldVCardLines(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const lines: string[] = [];

  for (const line of rawLines) {
    if (lines.length > 0 && (line.startsWith(' ') || line.startsWith('\t'))) {
      lines[lines.length - 1] += line.slice(1);
    } else if (
      lines.length > 0 &&
      lines[lines.length - 1].endsWith('=') &&
      /QUOTED-PRINTABLE/i.test(lines[lines.length - 1].split(':')[0] ?? '')
    ) {
      lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1) + line;
    } else {
      lines.push(line);
    }
  }

  return lines;
}

function splitUnescaped(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = '';
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) {
      current += '\\' + ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === delimiter) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function splitStreetAndHouseNumber(combined: string): { street: string; house_number: string } {
  const trimmed = combined.trim();
  if (!trimmed) return { street: '', house_number: '' };

  // Match German/European format: "Musterstraße 12a"
  const trailingNum = trimmed.match(/^(.+?)\s+(\d+[a-zA-Z0-9\-\/]*)$/);
  if (trailingNum) {
    return { street: trailingNum[1].trim(), house_number: trailingNum[2].trim() };
  }

  // Match US/UK format: "123 Main Street"
  const leadingNum = trimmed.match(/^(\d+[a-zA-Z]?)\s+(.+)$/);
  if (leadingNum) {
    return { street: leadingNum[2].trim(), house_number: leadingNum[1].trim() };
  }

  return { street: trimmed, house_number: '' };
}

function normalizeBirthday(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean) || /^--\d{2}-\d{2}$/.test(clean)) {
    return clean;
  }
  const compact = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  const compactNoYear = clean.match(/^--(\d{2})(\d{2})$/);
  if (compactNoYear) {
    return `--${compactNoYear[1]}-${compactNoYear[2]}`;
  }
  const isoPrefix = clean.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoPrefix) {
    return isoPrefix[1];
  }
  return '';
}

export function serializeContactToVCard(contact: Contact, version: '3.0' | '4.0' = '3.0'): string {
  const lines: string[] = ['BEGIN:VCARD', `VERSION:${version}`];

  const fullNameParts = [contact.first_name, contact.middle_name, contact.last_name]
    .map((p) => p.trim())
    .filter(Boolean);
  const fn = fullNameParts.join(' ') || 'Unnamed Contact';

  lines.push(`UID:urn:uuid:${contact.uuid}`);
  lines.push(
    `N:${escapeVCardValue(contact.last_name)};${escapeVCardValue(contact.first_name)};${escapeVCardValue(contact.middle_name)};;`,
  );
  lines.push(`FN:${escapeVCardValue(fn)}`);

  if (contact.birthday) {
    lines.push(`BDAY:${contact.birthday}`);
  }

  if (contact.email_private) {
    lines.push(
      version === '4.0'
        ? `EMAIL;TYPE=home:${escapeVCardValue(contact.email_private)}`
        : `EMAIL;TYPE=INTERNET,HOME:${escapeVCardValue(contact.email_private)}`,
    );
  }
  if (contact.email_work) {
    lines.push(
      version === '4.0'
        ? `EMAIL;TYPE=work:${escapeVCardValue(contact.email_work)}`
        : `EMAIL;TYPE=INTERNET,WORK:${escapeVCardValue(contact.email_work)}`,
    );
  }

  if (contact.phone_mobile) {
    lines.push(
      version === '4.0'
        ? `TEL;TYPE=cell;VALUE=uri:tel:${escapeVCardValue(contact.phone_mobile)}`
        : `TEL;TYPE=CELL:${escapeVCardValue(contact.phone_mobile)}`,
    );
  }
  if (contact.phone_home) {
    lines.push(
      version === '4.0'
        ? `TEL;TYPE=home;VALUE=uri:tel:${escapeVCardValue(contact.phone_home)}`
        : `TEL;TYPE=HOME:${escapeVCardValue(contact.phone_home)}`,
    );
  }
  if (contact.phone_work) {
    lines.push(
      version === '4.0'
        ? `TEL;TYPE=work;VALUE=uri:tel:${escapeVCardValue(contact.phone_work)}`
        : `TEL;TYPE=WORK:${escapeVCardValue(contact.phone_work)}`,
    );
  }

  if (contact.street || contact.house_number || contact.postal_code || contact.city) {
    const streetCombined = [contact.street, contact.house_number].filter(Boolean).join(' ');
    lines.push(
      `ADR;TYPE=HOME:;;${escapeVCardValue(streetCombined)};${escapeVCardValue(contact.city)};;${escapeVCardValue(contact.postal_code)};`,
    );
    if (contact.house_number) {
      lines.push(`X-CARDIUM-STREET:${escapeVCardValue(contact.street)}`);
      lines.push(`X-CARDIUM-HOUSENUMBER:${escapeVCardValue(contact.house_number)}`);
    }
  }

  if (contact.tags.length > 0) {
    lines.push(`CATEGORIES:${contact.tags.map((t) => escapeVCardValue(t.name)).join(',')}`);
  }

  if (contact.notes) {
    lines.push(`NOTE:${escapeVCardValue(contact.notes)}`);
  }

  if (contact.photo) {
    const match = contact.photo.match(/^data:image\/(webp|jpeg|jpg|png|gif);base64,([A-Za-z0-9+/=]+)$/i);
    if (match) {
      const subtype = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
      const b64 = match[2];
      const photoLine =
        version === '4.0'
          ? `PHOTO:data:image/${subtype};base64,${b64}`
          : `PHOTO;ENCODING=b;TYPE=${subtype.toUpperCase()}:${b64}`;
      lines.push(foldVCardLine(photoLine));
    }
  }

  const rev = contact.updated_at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  lines.push(`REV:${rev}`);
  lines.push('END:VCARD');

  return lines.join('\r\n');
}

export function serializeContactsToVCard(contacts: Contact[], version: '3.0' | '4.0' = '3.0'): string {
  return contacts.map((c) => serializeContactToVCard(c, version)).join('\r\n') + (contacts.length ? '\r\n' : '');
}

export function parseVCards(rawText: string): ParsedVCardContact[] {
  const lines = unfoldVCardLines(rawText);
  const results: ParsedVCardContact[] = [];

  let inCard = false;
  let cardLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/^BEGIN:VCARD$/i.test(trimmed)) {
      inCard = true;
      cardLines = [];
      continue;
    }

    if (/^END:VCARD$/i.test(trimmed)) {
      if (inCard) {
        const parsed = parseSingleVCard(cardLines);
        if (parsed) results.push(parsed);
      }
      inCard = false;
      cardLines = [];
      continue;
    }

    if (inCard) {
      cardLines.push(line);
    }
  }

  return results;
}

function parseSingleVCard(cardLines: string[]): ParsedVCardContact | null {
  let uuid: string | undefined;
  let firstName = '';
  let lastName = '';
  let middleName = '';
  let fnFallback = '';
  let birthday = '';
  let emailPrivate = '';
  let emailWork = '';
  let phoneHome = '';
  let phoneWork = '';
  let phoneMobile = '';
  let street = '';
  let houseNumber = '';
  let explicitStreet: string | null = null;
  let explicitHouseNumber: string | null = null;
  let postalCode = '';
  let city = '';
  let notes = '';
  let photo = '';
  const tagNames: string[] = [];

  for (const line of cardLines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const rawProp = line.slice(0, colonIdx);
    let rawValue = line.slice(colonIdx + 1);

    const propSegments = rawProp.split(';');
    const propNameWithGroup = propSegments[0] ?? '';
    const propName = (propNameWithGroup.includes('.')
      ? propNameWithGroup.split('.').pop()!
      : propNameWithGroup
    ).toUpperCase();

    const paramsUpper = propSegments.slice(1).join(';').toUpperCase();
    if (paramsUpper.includes('QUOTED-PRINTABLE')) {
      rawValue = decodeQuotedPrintableUtf8(rawValue);
    }

    switch (propName) {
      case 'UID': {
        const cleaned = unescapeVCardValue(rawValue).trim().replace(/^urn:uuid:/i, '');
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleaned)) {
          uuid = cleaned.toLowerCase();
        }
        break;
      }
      case 'N': {
        const parts = splitUnescaped(rawValue, ';').map(unescapeVCardValue);
        lastName = (parts[0] ?? '').trim();
        firstName = (parts[1] ?? '').trim();
        middleName = (parts[2] ?? '').trim();
        break;
      }
      case 'FN': {
        fnFallback = unescapeVCardValue(rawValue).trim();
        break;
      }
      case 'BDAY': {
        birthday = normalizeBirthday(unescapeVCardValue(rawValue));
        break;
      }
      case 'EMAIL': {
        const email = unescapeVCardValue(rawValue).trim().replace(/^mailto:/i, '').trim();
        if (!email || !isValidEmail(email)) break;
        if (paramsUpper.includes('WORK')) {
          if (!emailWork) emailWork = email;
          else if (!emailPrivate) emailPrivate = email;
        } else if (paramsUpper.includes('HOME')) {
          if (!emailPrivate) emailPrivate = email;
          else if (!emailWork) emailWork = email;
        } else {
          if (!emailPrivate) emailPrivate = email;
          else if (!emailWork) emailWork = email;
        }
        break;
      }
      case 'PHOTO': {
        const cleaned = rawValue.trim();
        if (!cleaned || /^https?:\/\//i.test(cleaned)) break;
        const dataUriMatch = cleaned.match(/^data:image\/(webp|jpeg|jpg|png|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (dataUriMatch) {
          const subtype = dataUriMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : dataUriMatch[1].toLowerCase();
          const b64 = dataUriMatch[2].replace(/\s+/g, '');
          const candidate = `data:image/${subtype};base64,${b64}`;
          if (candidate.length <= MAX_PHOTO_DATA_URL_LENGTH) photo = candidate;
        } else {
          const b64 = cleaned.replace(/\s+/g, '');
          if (b64.length > 0 && /^[A-Za-z0-9+/=]+$/.test(b64)) {
            let subtype = 'jpeg';
            if (paramsUpper.includes('PNG')) subtype = 'png';
            else if (paramsUpper.includes('WEBP')) subtype = 'webp';
            else if (paramsUpper.includes('GIF')) subtype = 'gif';
            const candidate = `data:image/${subtype};base64,${b64}`;
            if (candidate.length <= MAX_PHOTO_DATA_URL_LENGTH) photo = candidate;
          }
        }
        break;
      }
      case 'TEL': {
        let phone = unescapeVCardValue(rawValue).trim().replace(/^tel:/i, '').trim();
        if (!phone) break;
        if (paramsUpper.includes('CELL') || paramsUpper.includes('MOBILE') || paramsUpper.includes('IPHONE')) {
          if (!phoneMobile) phoneMobile = phone;
        } else if (paramsUpper.includes('WORK')) {
          if (!phoneWork) phoneWork = phone;
        } else if (paramsUpper.includes('HOME')) {
          if (!phoneHome) phoneHome = phone;
        } else {
          if (!phoneHome) phoneHome = phone;
          else if (!phoneMobile) phoneMobile = phone;
          else if (!phoneWork) phoneWork = phone;
        }
        break;
      }
      case 'ADR': {
        const parts = splitUnescaped(rawValue, ';').map(unescapeVCardValue);
        const extAddr = (parts[1] ?? '').trim();
        const streetAddr = (parts[2] ?? '').trim();
        const locality = (parts[3] ?? '').trim();
        const zip = (parts[5] ?? '').trim();

        const combinedStreet = [streetAddr, extAddr].filter(Boolean).join(' ');
        if (combinedStreet && !street) {
          const split = splitStreetAndHouseNumber(combinedStreet);
          street = split.street;
          houseNumber = split.house_number;
        }
        if (locality && !city) city = locality;
        if (zip && !postalCode) postalCode = zip;
        break;
      }
      case 'X-CARDIUM-STREET': {
        explicitStreet = unescapeVCardValue(rawValue).trim();
        break;
      }
      case 'X-CARDIUM-HOUSENUMBER': {
        explicitHouseNumber = unescapeVCardValue(rawValue).trim();
        break;
      }
      case 'CATEGORIES': {
        const cats = splitUnescaped(rawValue, ',')
          .map((c) => unescapeVCardValue(c).trim())
          .filter(Boolean);
        for (const cat of cats) {
          if (!tagNames.some((t) => t.toLowerCase() === cat.toLowerCase())) {
            tagNames.push(cat);
          }
        }
        break;
      }
      case 'NOTE': {
        notes = unescapeVCardValue(rawValue).trim();
        break;
      }
    }
  }

  if (explicitStreet !== null) street = explicitStreet;
  if (explicitHouseNumber !== null) houseNumber = explicitHouseNumber;

  if (!firstName && !lastName && fnFallback) {
    const tokens = fnFallback.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      firstName = tokens[0];
    } else if (tokens.length === 2) {
      firstName = tokens[0];
      lastName = tokens[1];
    } else if (tokens.length > 2) {
      firstName = tokens[0];
      lastName = tokens[tokens.length - 1];
      middleName = tokens.slice(1, -1).join(' ');
    }
  }

  if (!firstName && !lastName) {
    return null;
  }

  return {
    uuid,
    tagNames,
    input: {
      first_name: firstName,
      last_name: lastName,
      middle_name: middleName,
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
      photo,
    },
  };
}
