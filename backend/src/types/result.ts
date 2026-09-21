/**
 * Loading, error and partial-data states.
 *
 * These exist so that "we don't have this" is a value the UI can render, rather
 * than something it has to infer from a zero or an empty string. Nothing in this
 * codebase may substitute a placeholder number for missing data.
 */

/** A field that the API did not give us. Carried alongside successful data. */
export interface FieldGap {
  /** Dotted path into the normalized shape, e.g. `current.pressureHpa`. */
  path: string;
  reason: 'absent-from-response' | 'null-in-response';
}

export type AppError =
  | { kind: 'network'; message: string }
  | { kind: 'timeout'; timeoutMs: number }
  | { kind: 'location-not-found'; query: string }
  | { kind: 'upstream'; status: number; reason: string | null }
  | { kind: 'invalid-response'; detail: string }
  | { kind: 'bad-request'; detail: string };

/**
 * What a consumer holds for a piece of remote data.
 *
 * `success` carries `gaps` because a response can be usable and incomplete at
 * the same time — pressure missing while everything else arrived is a success
 * with one gap, not an error and not a pressure of 0.
 */
export type DataState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T; gaps: FieldGap[] }
  | { status: 'error'; error: AppError };

/** Internal result of a fetch + normalize pass, before it becomes a DataState. */
export type Result<T> =
  | { ok: true; value: T; gaps: FieldGap[] }
  | { ok: false; error: AppError };

export const ok = <T>(value: T, gaps: FieldGap[] = []): Result<T> => ({ ok: true, value, gaps });
export const err = <T>(error: AppError): Result<T> => ({ ok: false, error });

/** HTTP status this error should be reported to the frontend with. */
export function statusForError(error: AppError): number {
  switch (error.kind) {
    case 'bad-request':
      return 400;
    case 'location-not-found':
      return 404;
    case 'timeout':
      return 504;
    case 'network':
    case 'upstream':
    case 'invalid-response':
      return 502;
  }
}
