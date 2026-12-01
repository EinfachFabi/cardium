/**
 * ITU-T E.164 two-digit country calling codes (prefix-free with 1-digit codes 1 & 7;
 * all other valid E.164 country codes are 3 digits).
 */
const TWO_DIGIT_COUNTRY_CODES = new Set([
  '20', '27', '30', '31', '32', '33', '34', '36', '39',
  '40', '41', '43', '44', '45', '46', '47', '48', '49',
  '51', '52', '53', '54', '55', '56', '57', '58',
  '60', '61', '62', '63', '64', '65', '66',
  '81', '82', '84', '86',
  '90', '91', '92', '93', '94', '95', '98',
]);

function getCountryCodeLength(digits: string): number {
  if (digits.length === 0) return 0;
  if (digits[0] === '1' || digits[0] === '7') return 1;
  if (digits.length >= 2 && TWO_DIGIT_COUNTRY_CODES.has(digits.slice(0, 2))) return 2;
  return 3;
}

function getNationalPrefixLength(countryCode: string, nationalDigits: string): number {
  switch (countryCode) {
    case '49':
      if (/^(30|40|69|89)/.test(nationalDigits)) return 2;
      return 3;
    case '41':
      return 2;
    case '43':
      return nationalDigits.startsWith('1') ? 1 : 3;
    case '44':
      if (nationalDigits.startsWith('20')) return 2;
      if (nationalDigits.startsWith('7') || nationalDigits.startsWith('1')) return 4;
      return 3;
    case '1':
      return 3;
    default:
      return 3;
  }
}

function formatInternationalParts(
  prefixToken: '+' | '00',
  digitsAfterPrefix: string,
  appendSpaceOnBoundary: boolean,
): string {
  if (digitsAfterPrefix.length === 0) return prefixToken;
  const ccLen = getCountryCodeLength(digitsAfterPrefix);
  if (digitsAfterPrefix.length < ccLen) return `${prefixToken}${digitsAfterPrefix}`;

  const cc = digitsAfterPrefix.slice(0, ccLen);
  const rest = digitsAfterPrefix.slice(ccLen);
  if (rest.length === 0) {
    return appendSpaceOnBoundary ? `${prefixToken}${cc} ` : `${prefixToken}${cc}`;
  }

  const ndcLen = getNationalPrefixLength(cc, rest);
  if (rest.length < ndcLen) {
    return `${prefixToken}${cc} ${rest}`;
  }

  const ndc = rest.slice(0, ndcLen);
  const subscriber = rest.slice(ndcLen);
  if (subscriber.length === 0) {
    return appendSpaceOnBoundary ? `${prefixToken}${cc} ${ndc} ` : `${prefixToken}${cc} ${ndc}`;
  }

  return `${prefixToken}${cc} ${ndc} ${subscriber}`;
}

/**
 * Formats a phone number by inserting spaces after the country code (e.g. "+49")
 * and mobile/area prefix (e.g. "170", "30", "0170").
 * Preserves custom punctuation (such as hyphens or parentheses) untouched.
 */
export function formatPhoneNumber(
  raw: string,
  options?: { appendSpaceOnBoundary?: boolean },
): string {
  if (!raw) return '';
  const appendSpaceOnBoundary = Boolean(options?.appendSpaceOnBoundary);

  // Preserve numbers containing custom non-space punctuation (e.g. "+1-202-555-0101")
  if (!/^\s*\+?[\d\s]*$/.test(raw)) {
    return raw.trim().replace(/\s+/g, ' ');
  }

  const trimmedStart = raw.replace(/^\s+/, '');
  if (!trimmedStart) return '';

  const hasPlus = trimmedStart.startsWith('+');
  const digits = trimmedStart.replace(/\D/g, '');

  if (hasPlus) {
    return formatInternationalParts('+', digits, appendSpaceOnBoundary);
  }

  if (digits.startsWith('00')) {
    return formatInternationalParts('00', digits.slice(2), appendSpaceOnBoundary);
  }

  if (digits.startsWith('0')) {
    const prefixLen = /^0(30|40|69|89)/.test(digits) ? 3 : 4;
    if (digits.length < prefixLen) return digits;
    const prefix = digits.slice(0, prefixLen);
    const subscriber = digits.slice(prefixLen);
    if (subscriber.length === 0) {
      return appendSpaceOnBoundary ? `${prefix} ` : prefix;
    }
    return `${prefix} ${subscriber}`;
  }

  // Bare German mobile prefix typed without +49 or leading 0 (e.g. "170 1234567")
  if (/^(15\d|16\d|17\d)/.test(digits)) {
    if (digits.length === 3) {
      return appendSpaceOnBoundary ? `${digits} ` : digits;
    }
    if (digits.length > 3) {
      return `${digits.slice(0, 3)} ${digits.slice(3)}`;
    }
  }

  return trimmedStart.replace(/\s+/g, ' ').trim();
}

/**
 * Live phone input formatter for text inputs.
 * Appends a trailing space right after a completed country code or area/mobile prefix
 * only while inserting characters, so Backspace/Delete never gets trapped on a space.
 */
export function formatPhoneOnChange(prevValue: string, nextValue: string): string {
  if (!nextValue) return '';
  if (!/^\s*\+?[\d\s]*$/.test(nextValue)) {
    return nextValue;
  }
  const isInserting = nextValue.length > prevValue.length;
  return formatPhoneNumber(nextValue, { appendSpaceOnBoundary: isInserting });
}

/**
 * Converts a display phone number into a dialable `tel:` URI by stripping whitespace
 * and visual separators while preserving a leading `+`.
 */
export function toTelHref(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const stripped = trimmed.replace(/[\s().\-/]+/g, '');
  if (hasPlus) {
    return `tel:+${stripped.replace(/^\++/, '')}`;
  }
  return `tel:${stripped}`;
}
