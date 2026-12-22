export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type Log = (message: string) => void;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Like `errorMessage`, but prefers the system code (`ENOTFOUND`, ...) `fetch` hides in `cause`. */
export function networkErrorMessage(error: unknown): string {
  if (error instanceof Error && isRecord(error.cause) && typeof error.cause.code === 'string') {
    return error.cause.code;
  }
  return errorMessage(error);
}

export function isFileNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function toIso(timestamp: number): string {
  return new Date(timestamp).toISOString();
}
