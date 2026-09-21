import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Load a recorded Open-Meteo response. Typed at the call site as the raw shape. */
export function fixture<T>(name: string): T {
  const path = fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Structured clone so a test can mutate a fixture without affecting the others. */
export function mutate<T>(value: T, edit: (draft: T) => void): T {
  const copy = structuredClone(value);
  edit(copy);
  return copy;
}
