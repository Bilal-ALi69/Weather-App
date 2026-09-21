import type { AppError, Result } from '../types/result';
import { err, ok } from '../types/result';
import type { RawErrorResponse } from './raw.types';

const DEFAULT_TIMEOUT_MS = 10_000;

function isApiError(body: unknown): body is RawErrorResponse {
  return (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    (body as { error: unknown }).error === true
  );
}

/**
 * Fetch and parse JSON from Open-Meteo, mapping every failure mode onto a typed
 * AppError. Nothing throws past this boundary — callers branch on the Result.
 */
export async function fetchOpenMeteo<T>(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Result<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') {
      return err<T>({ kind: 'timeout', timeoutMs });
    }
    return err<T>({
      kind: 'network',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  } finally {
    clearTimeout(timer);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return err<T>({
      kind: 'invalid-response',
      detail: `Open-Meteo returned non-JSON (HTTP ${response.status})`,
    });
  }

  // Open-Meteo signals bad requests with 400 + {error: true, reason}.
  if (isApiError(body)) {
    const error: AppError = response.status === 400
      ? { kind: 'bad-request', detail: body.reason }
      : { kind: 'upstream', status: response.status, reason: body.reason };
    return err<T>(error);
  }

  if (!response.ok) {
    return err<T>({ kind: 'upstream', status: response.status, reason: null });
  }

  return ok(body as T);
}
