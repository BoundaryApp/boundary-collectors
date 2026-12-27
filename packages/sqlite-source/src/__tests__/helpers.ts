import Database from 'better-sqlite3';
import { applyBaseSchema } from '../schema.ts';

export function memoryDb(): Database.Database {
  const db = new Database(':memory:');
  applyBaseSchema(db);
  return db;
}
