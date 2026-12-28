const UNITS = ["KB", "MB", "GB"];

export function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${String(bytes)} bytes`;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1023.95 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${UNITS[unit] ?? ""}`;
}

const LARGE_FILE = 100 * 1024 * 1024;

/** The browser needs a lot of memory for such a file, so the page asks first. */
export function isLarge(bytes: number): boolean {
  return bytes > LARGE_FILE;
}

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

const EXACT_DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });

/** With seconds, for the audit log. */
export function formatExactDate(iso: string): string {
  return EXACT_DATE.format(new Date(iso));
}

export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

const GIGABYTE = 1024 ** 3;

/** For the fields where an admin types a limit. */
export function toGigabytes(bytes: number): number {
  return Math.round((bytes / GIGABYTE) * 1000) / 1000;
}

export function fromGigabytes(value: number): number {
  return Math.round(value * GIGABYTE);
}

export function count(number: number, what: string): string {
  return `${String(number)} ${what}${number === 1 ? "" : "s"}`;
}
