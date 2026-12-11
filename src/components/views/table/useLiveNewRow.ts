// "+ New" on an attached table. WHY two paths: a table that takes an empty row keeps the one-click
// add of every other table; a table with a required column would have its empty row refused by the
// engine (the owner saw the row appear and vanish, 2026-12-11), so it asks for the values first.
import { useState } from 'react';
import { getLiveSchema } from '../../../store/live/liveMountClient';
import { liveTableTakesEmptyRow } from '../../../store/live/liveRowInsert';
import { parseLiveDatabaseId } from '../../../store/live/liveTypes';
import type { DatabaseSchema, PropertyValue } from '../../../types/database';

type Preset = Record<string, PropertyValue>;

export function useLiveNewRow(database: DatabaseSchema | null | undefined) {
  const [asked, setAsked] = useState<{ databaseId: string; preset: Preset }>();
  const mount = database ? parseLiveDatabaseId(database.id) : null;
  const add = (preset: Preset, addInline: () => void) => {
    if (!database || !mount) { addInline(); return; }
    const ask = () => setAsked({ databaseId: database.id, preset });
    getLiveSchema(mount.dbId).then((schema) => {
      const table = schema.tables.find((candidate) => candidate.name === mount.table);
      if (table && liveTableTakesEmptyRow(table)) addInline();
      else ask();
    }).catch(ask); // the form says the columns could not be read
  };
  return { mount, preset: asked && asked.databaseId === database?.id ? asked.preset : undefined, add, close: () => setAsked(undefined) };
}
