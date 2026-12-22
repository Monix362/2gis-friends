import fs from 'node:fs';
import { errorMessage, isFileNotFound, isRecord } from './utils.js';

export interface HiddenEntry {
  name: string;
  since: number;
  until: number;
  /** Hidden by the user rather than by the watcher, so it must never be shown automatically. */
  manual?: boolean;
}

function isHiddenEntry(value: unknown): value is HiddenEntry {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.since === 'number' &&
    typeof value.until === 'number'
  );
}

function readEntries(file: string): Map<string, HiddenEntry> {
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (isFileNotFound(error)) return new Map();
    // Starting from scratch here would silently forget who has to be shown again.
    throw new Error(`cannot read state file ${file}: ${errorMessage(error)}`, { cause: error });
  }

  const hidden = isRecord(data) ? (data.hidden ?? {}) : undefined;
  if (!isRecord(hidden)) throw new Error(`state file ${file} is malformed`);
  const entries = new Map<string, HiddenEntry>();
  for (const [userId, entry] of Object.entries(hidden)) {
    if (!isHiddenEntry(entry)) throw new Error(`state file ${file}: bad entry for ${userId}`);
    entries.set(userId, entry);
  }
  return entries;
}

/** Friends my location is hidden from. Kept in memory only when no file is given. */
export class HiddenStore {
  readonly #file: string | undefined;
  readonly #entries: Map<string, HiddenEntry>;

  constructor(file?: string) {
    this.#file = file;
    this.#entries = file === undefined ? new Map<string, HiddenEntry>() : readEntries(file);
  }

  has(userId: string): boolean {
    return this.#entries.has(userId);
  }

  get(userId: string): HiddenEntry | undefined {
    return this.#entries.get(userId);
  }

  entries(): [userId: string, entry: HiddenEntry][] {
    return [...this.#entries];
  }

  set(userId: string, entry: HiddenEntry): void {
    this.#entries.set(userId, entry);
    this.#save();
  }

  delete(userId: string): void {
    this.#entries.delete(userId);
    this.#save();
  }

  /** Writes through a temporary file so that a crash never leaves a truncated state. */
  #save(): void {
    if (this.#file === undefined) return;
    const temporary = `${this.#file}.tmp`;
    const data = { hidden: Object.fromEntries(this.#entries) };
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2));
    fs.renameSync(temporary, this.#file);
  }
}
