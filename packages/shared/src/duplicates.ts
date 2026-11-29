import type { Contact, DuplicateGroup, DuplicateMatchReason } from './types.js';

function normalizeNameKey(contact: Contact): string {
  const joined = [contact.first_name, contact.last_name]
    .map((part) => part.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join(' ');
  return joined.length >= 2 ? joined : '';
}

function extractPhoneKeys(contact: Contact): string[] {
  const keys = new Set<string>();
  for (const raw of [contact.phone_mobile, contact.phone_home, contact.phone_work]) {
    const digits = raw.replace(/\D+/g, '');
    if (digits.length < 6) continue;
    keys.add(`exact:${digits}`);
    if (digits.length >= 8) {
      keys.add(`tail8:${digits.slice(-8)}`);
    }
  }
  return Array.from(keys);
}

function extractEmailKeys(contact: Contact): string[] {
  const keys = new Set<string>();
  for (const raw of [contact.email_private, contact.email_work]) {
    const cleaned = raw.trim().toLowerCase();
    if (cleaned) keys.add(cleaned);
  }
  return Array.from(keys);
}

function contactCompletenessScore(c: Contact): number {
  let score = 0;
  const fields = [
    c.first_name,
    c.middle_name,
    c.last_name,
    c.birthday,
    c.email_private,
    c.email_work,
    c.phone_mobile,
    c.phone_home,
    c.phone_work,
    c.street,
    c.house_number,
    c.postal_code,
    c.city,
    c.notes,
    c.photo,
    c.folder_uuid ?? '',
  ];
  for (const value of fields) {
    if (value && value.trim()) score++;
  }
  score += c.tags.length * 0.5;
  return score;
}

/**
 * Finds groups of likely duplicate contacts by matching normalized full name,
 * normalized phone numbers (exact or trailing 8 digits), or email addresses.
 */
export function findDuplicateGroups(contacts: Contact[]): DuplicateGroup[] {
  const n = contacts.length;
  if (n < 2) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const groupReasons = new Map<number, Set<DuplicateMatchReason>>();

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const union = (a: number, b: number, reason: DuplicateMatchReason) => {
    const ra = find(a);
    const rb = find(b);
    const target = ra;
    if (ra !== rb) {
      parent[rb] = ra;
      const merged = groupReasons.get(ra) ?? new Set<DuplicateMatchReason>();
      const other = groupReasons.get(rb);
      if (other) {
        for (const r of other) merged.add(r);
        groupReasons.delete(rb);
      }
      merged.add(reason);
      groupReasons.set(target, merged);
    } else {
      const existing = groupReasons.get(target) ?? new Set<DuplicateMatchReason>();
      existing.add(reason);
      groupReasons.set(target, existing);
    }
  };

  const byName = new Map<string, number>();
  const byPhone = new Map<string, number>();
  const byEmail = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const contact = contacts[i];

    const nameKey = normalizeNameKey(contact);
    if (nameKey) {
      const prev = byName.get(nameKey);
      if (prev !== undefined) union(prev, i, 'name');
      else byName.set(nameKey, i);
    }

    for (const phoneKey of extractPhoneKeys(contact)) {
      const prev = byPhone.get(phoneKey);
      if (prev !== undefined) union(prev, i, 'phone');
      else byPhone.set(phoneKey, i);
    }

    for (const emailKey of extractEmailKeys(contact)) {
      const prev = byEmail.get(emailKey);
      if (prev !== undefined) union(prev, i, 'email');
      else byEmail.set(emailKey, i);
    }
  }

  const components = new Map<number, Contact[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = components.get(root) ?? [];
    list.push(contacts[i]);
    components.set(root, list);
  }

  const groups: DuplicateGroup[] = [];
  for (const [root, list] of components.entries()) {
    if (list.length < 2) continue;
    list.sort((a, b) => {
      const diff = contactCompletenessScore(b) - contactCompletenessScore(a);
      if (diff !== 0) return diff;
      return a.created_at.localeCompare(b.created_at);
    });
    const reasons: DuplicateMatchReason[] = Array.from(
      groupReasons.get(root) ?? (['name'] as DuplicateMatchReason[]),
    );
    groups.push({
      id: list.map((c) => c.uuid).sort().join(':'),
      reasons,
      contacts: list,
    });
  }

  groups.sort((a, b) => {
    if (b.contacts.length !== a.contacts.length) return b.contacts.length - a.contacts.length;
    const nameA = `${a.contacts[0].last_name} ${a.contacts[0].first_name}`.trim();
    const nameB = `${b.contacts[0].last_name} ${b.contacts[0].first_name}`.trim();
    return nameA.localeCompare(nameB);
  });

  return groups;
}
