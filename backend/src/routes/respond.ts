import type { Response } from 'express';
import type { AppError, FieldGap } from '../types/result';
import { statusForError } from '../types/result';

/**
 * Responses are `DataState` minus the `loading` case, so the frontend can drop a
 * parsed body straight into component state without reshaping it.
 */
export function sendSuccess<T>(
  res: Response,
  data: T,
  gaps: FieldGap[],
  cache: { hit: boolean; maxAgeSeconds: number },
): void {
  res.setHeader('X-Cache', cache.hit ? 'HIT' : 'MISS');
  res.setHeader('Cache-Control', `private, max-age=${cache.maxAgeSeconds}`);
  res.status(200).json({ status: 'success', data, gaps });
}

export function sendError(res: Response, error: AppError): void {
  res.setHeader('X-Cache', 'MISS');
  res.status(statusForError(error)).json({ status: 'error', error });
}
