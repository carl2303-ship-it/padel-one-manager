/** PIN de acesso Padel1: exactamente 4 dígitos na UI. */

export const ACCESS_PIN_LENGTH = 4;
export const DEFAULT_RESET_PIN = '1234';

const PIN_RE = /^\d{4}$/;
const AUTH_PIN_PREFIX = 'P1pin:';

export function isAccessPin(value: string | null | undefined): boolean {
  return PIN_RE.test(String(value || '').trim());
}

/** Auth storage for a 4-digit PIN (Supabase min password length). */
export function toAuthPassword(pinOrPassword: string): string {
  const v = String(pinOrPassword || '').trim();
  if (isAccessPin(v)) return `${AUTH_PIN_PREFIX}${v}`;
  return v;
}

/** Canonical auth password after staff reset. */
export function defaultResetAuthPassword(): string {
  return toAuthPassword(DEFAULT_RESET_PIN);
}
