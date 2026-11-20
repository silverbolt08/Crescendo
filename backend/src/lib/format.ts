/** Date-only columns are stored as UTC midnight; expose them as YYYY-MM-DD. */
export const toDateOnly = (d: Date) => d.toISOString().slice(0, 10);
export const fromDateOnly = (s: string) => new Date(`${s}T00:00:00.000Z`);
