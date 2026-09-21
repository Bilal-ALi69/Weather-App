import type { FieldGap } from '../types/result';

/**
 * Collects the fields an API response didn't give us.
 *
 * Granularity is deliberate: scalar fields on `current` are recorded
 * individually, while a series records one gap for a missing field *array*
 * (`hourly.temperature_2m`) rather than one per hour. A null at a single index
 * inside an otherwise-present series is already visible as a null in the data —
 * 168 near-identical gap entries would bury the structural problems that matter.
 */
export class GapCollector {
  private readonly gaps: FieldGap[] = [];

  record(path: string, reason: FieldGap['reason']): void {
    this.gaps.push({ path, reason });
  }

  /** Read a scalar, recording why it's missing when it is. Never substitutes a value. */
  pick<T>(path: string, raw: T | null | undefined): T | null {
    if (raw === undefined) {
      this.record(path, 'absent-from-response');
      return null;
    }
    if (raw === null) {
      this.record(path, 'null-in-response');
      return null;
    }
    return raw;
  }

  /** Read a series field, recording one gap if the whole array is absent. */
  series<T>(path: string, raw: (T | null)[] | undefined): (T | null)[] | undefined {
    if (raw === undefined) {
      this.record(path, 'absent-from-response');
      return undefined;
    }
    return raw;
  }

  list(): FieldGap[] {
    return [...this.gaps];
  }
}
