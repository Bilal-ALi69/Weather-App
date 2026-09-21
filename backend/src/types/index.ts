export type {
  AirQuality,
  AirQualityReading,
  CurrentConditions,
  DailyPoint,
  Forecast,
  ForecastUnits,
  HourlyPoint,
  LocationMeta,
  MotionInputs,
  Place,
  WindVector,
} from './domain';

export type { AppError, DataState, FieldGap, Result } from './result';
export { err, ok, statusForError } from './result';
