export function normalizePhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const cleaned = phone.trim().replace(/[\s\-\(\)\.]/g, '');
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }
  if (cleaned.startsWith('00')) {
    const digits = cleaned.slice(2).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }
  const digits = cleaned.replace(/\D/g, '');
  if (/^9[1236]\d{7}$/.test(digits)) return `+351${digits}`;
  if (/^3519\d{8}$/.test(digits)) return `+${digits}`;
  if (digits) return `+351${digits}`;
  return '';
}
