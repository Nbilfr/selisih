import type { RowError } from '../domain/csv.ts';

/** Kesalahan yang pesannya aman dan berguna untuk pengguna. */
export class UserError extends Error {
  rows: RowError[];
  constructor(message: string, rows: RowError[] = []) { super(message); this.rows = rows; }
}
