export interface TableSection {
  id: string;
  name: string;
  tables: string[];
}

export function getTableCodePrefix(section: Pick<TableSection, 'id' | 'name'> | string): string | null {
  const label = typeof section === 'string' ? section : `${section.id} ${section.name}`;
  const normalized = label.toUpperCase();
  if (normalized.includes('GARDEN')) return 'B';
  if (normalized.includes('PRIVATE')) return 'G';
  if (normalized.includes('INDOOR')) return 'R';
  if (normalized.includes('GROUND')) return 'G';
  if (normalized.includes('ROOFTOP') || normalized.includes('ROOF')) return 'R';
  if (/(?:^|[^A-Z])AC(?:$|[^A-Z])/.test(normalized)) return 'A';
  if (normalized.includes('TERRACE')) return 'T';
  return null;
}

export function getNextTableNumber(section: Pick<TableSection, 'id' | 'name' | 'tables'>): number {
  const prefix = getTableCodePrefix(section);
  const numbers = (section.tables || []).map(table => {
    const code = normalizeTableCodeForSection(table, section);
    const suffix = prefix && code.startsWith(prefix) ? code.slice(prefix.length) : code;
    return /^\d+$/.test(suffix) ? Number(suffix) : 0;
  });
  return Math.max(0, ...numbers) + 1;
}

/** Normalize an entered table code to its floor-specific code (G16, A1, R4, etc.). */
export function normalizeTableCodeForSection(value: string, section: Pick<TableSection, 'id' | 'name'> | string): string {
  let code = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!code) return '';
  const prefix = getTableCodePrefix(section);

  // Accept the display form (T-G1) and common mistyped forms (TG-16 / TA16).
  if (code.startsWith('T-')) code = code.slice(2);
  else if (prefix && prefix !== 'T' && code.startsWith('T')) {
    const withoutDisplayPrefix = code.slice(1);
    if (withoutDisplayPrefix.startsWith(prefix) || /^\d/.test(withoutDisplayPrefix)) code = withoutDisplayPrefix;
  } else if (prefix === 'T' && code.startsWith('TT')) {
    code = code.slice(1);
  }

  if (!prefix) return code;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existingFloorCode = code.match(/^([GARTB])[-_]*(\d+)$/);
  if (existingFloorCode) return `${prefix}${existingFloorCode[2]}`;
  const alreadyPrefixed = code.match(new RegExp(`^${escapedPrefix}[-_]*(.+)$`));
  if (alreadyPrefixed) return `${prefix}${alreadyPrefixed[1].replace(/^[-_]+/, '')}`;
  if (/^\d+$/.test(code)) return `${prefix}${code}`;
  return code;
}

export function formatPosTableLabel(tableNumber: string, sectionName: string): string {
  const code = normalizeTableCodeForSection(tableNumber, sectionName);
  const match = code.match(/^([A-Z]+)(\d+)$/);
  if (match) {
    const prefix = match[1];
    let num = Number(match[2]);
    if (prefix === 'G' && num >= 31 && num <= 38) num -= 30;
    else if (prefix === 'B' && num >= 41 && num <= 55) num -= 40;
    return `${prefix}-${num}`;
  }
  return /^\d+$/.test(code) ? code.padStart(2, '0') : code;
}

export function compareTableCodes(a: string, b: string): number {
  const left = String(a).match(/^([^\d]*)(\d+)$/);
  const right = String(b).match(/^([^\d]*)(\d+)$/);
  if (left && right) {
    const prefixOrder = left[1].localeCompare(right[1], undefined, { sensitivity: 'base' });
    if (prefixOrder !== 0) return prefixOrder;
    return Number(left[2]) - Number(right[2]);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export const DEFAULT_TABLE_SECTIONS: TableSection[] = [
  { id: "GROUND", name: "Ground Floor", tables: ["1", "2", "3", "4", "5"] },
  { id: "AC_HALL", name: "AC Family Hall", tables: ["6", "7", "8", "9", "10"] },
  { id: "GARDEN", name: "Garden / Terrace", tables: ["11", "12", "13", "14", "15"] }
];

export function extractAllTableNumbers(sections: TableSection[]): string[] {
  if (!Array.isArray(sections) || sections.length === 0) {
    return Array.from({ length: 15 }, (_, i) => String(i + 1));
  }

  const set = new Set<string>();
  sections.forEach(s => {
    if (Array.isArray(s.tables)) {
      s.tables.forEach(t => {
        const clean = String(t).trim();
        if (clean) set.add(clean);
      });
    }
  });

  if (set.size === 0) {
    return Array.from({ length: 15 }, (_, i) => String(i + 1));
  }

  return Array.from(set).sort(compareTableCodes);
}

export function getSectionNameForTable(tableNumber: string, sections: TableSection[]): string {
  const match = sections.find(s => s.tables?.includes(String(tableNumber)));
  return match?.name || "Dine-in Floor";
}
