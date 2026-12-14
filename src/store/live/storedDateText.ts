import type { SchemaProperty } from '../../types/database';
import { isAdvisoryDateTool } from './calendarDate';
import { secondsFromCivil } from './civilCalendar';
import { instantFromZonedFields } from './temporalZone';
import { resolveColumnTool } from './columnTool';
import { readTemporalCellForTool, temporalKindOf } from './temporalCellEdit';
import { canonicalShape, formatTemporalText } from './temporalText';

const rawView = { mode: 'raw' } as const;
const dateShape = canonicalShape('date');
const clockShape = { ...canonicalShape('datetime'), separator: 'T' } as const;

/** SQLite numeric storage uses UTC civil fields. Leave the text unzoned so
 * local calendar readers see those same fields. Sorting retains sub-day order
 * even when a DATE column displays only the day. */
export function storedDateText(value: unknown, prop?: SchemaProperty, purpose: 'display' | 'sort' = 'display'): unknown {
  if (prop?.type !== 'date' || !prop.typeContract?.affinity ||
      (typeof value !== 'number' && typeof value !== 'string')) return value;
  const tool = resolveColumnTool(prop, rawView);
  if (!isAdvisoryDateTool(tool)) return value;
  const kind = temporalKindOf(tool);
  if (kind !== 'date' && kind !== 'datetime') return value;
  const cell = readTemporalCellForTool(value, tool);
  if (!cell) return value;
  if (purpose === 'sort') {
    // Compare instants before DATE truncation, including fractional seconds
    // and offsets in ISO text. Keep Unix seconds at their original precision.
    if (cell.encoding === 'unix_seconds') return cell.source;
    if (cell.encoding === 'unix_millis') return cell.source / 1000;
    if (cell.encoding === 'text') {
      const { zone, fraction } = cell.shape;
      const seconds = zone ? instantFromZonedFields(cell.fields, zone) : secondsFromCivil(cell.fields);
      return seconds === null ? value : seconds + Number('0.' + fraction);
    }
    return secondsFromCivil(cell.fields);
  }
  if (cell.encoding === 'text' || cell.encoding === 'zoned_text') return value;
  if (kind === 'date') return formatTemporalText(cell.fields, dateShape);
  const text = formatTemporalText(cell.fields, clockShape);
  const millis = cell.encoding === 'unix_millis' ? ((cell.source % 1000) + 1000) % 1000 : 0;
  return millis ? text + '.' + String(millis).padStart(3, '0') : text;
}
