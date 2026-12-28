import { getDatabase } from './db.js';
import { getKysely, type NotificationOutboxRow } from './kysely.js';
import { singletonOf } from './singleton.js';

export interface NotificationOutboxEntry {
  id: string;
  channelId: string;
  ruleId: string;
  context: Record<string, unknown>;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
}

export class NotificationOutboxDatabase {
  private readonly k = getKysely();
  private readonly db = getDatabase();

  public insert(entry: Omit<NotificationOutboxEntry, 'attempts'>): void {
    const compiled = this.k
      .insertInto('notification_outbox')
      .values({
        id: entry.id,
        channel_id: entry.channelId,
        rule_id: entry.ruleId,
        context: JSON.stringify(entry.context),
        attempts: 0,
        next_attempt_at: entry.nextAttemptAt,
        created_at: entry.createdAt,
      })
      .compile();
    this.db.prepare(compiled.sql).run(...compiled.parameters);
  }

  /** Rows whose next attempt is due, oldest first. */
  public listDue(now: number, limit: number): NotificationOutboxEntry[] {
    const compiled = this.k
      .selectFrom('notification_outbox')
      .selectAll()
      .where('next_attempt_at', '<=', now)
      .orderBy('created_at', 'asc')
      .limit(limit)
      .compile();
    const rows = this.db
      .prepare(compiled.sql)
      .all(...compiled.parameters) as NotificationOutboxRow[];
    return rows.map(rowToEntry);
  }

  public reschedule(id: string, attempts: number, nextAttemptAt: number): void {
    const compiled = this.k
      .updateTable('notification_outbox')
      .set({ attempts, next_attempt_at: nextAttemptAt })
      .where('id', '=', id)
      .compile();
    this.db.prepare(compiled.sql).run(...compiled.parameters);
  }

  public delete(id: string): void {
    const compiled = this.k.deleteFrom('notification_outbox').where('id', '=', id).compile();
    this.db.prepare(compiled.sql).run(...compiled.parameters);
  }

  /** Makes every pending row due. Used at startup, when nothing is in flight anymore. */
  public releaseAll(now: number): void {
    const compiled = this.k
      .updateTable('notification_outbox')
      .set({ next_attempt_at: now })
      .compile();
    this.db.prepare(compiled.sql).run(...compiled.parameters);
  }

  public count(): number {
    const compiled = this.k
      .selectFrom('notification_outbox')
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .compile();
    return (this.db.prepare(compiled.sql).get(...compiled.parameters) as { total: number }).total;
  }
}

function rowToEntry(row: NotificationOutboxRow): NotificationOutboxEntry {
  let context: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.context);
    if (parsed && typeof parsed === 'object') context = parsed as Record<string, unknown>;
  } catch {
    // A corrupt payload renders as an empty context; the send itself still runs.
  }
  return {
    id: row.id,
    channelId: row.channel_id,
    ruleId: row.rule_id,
    context,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
  };
}

export const notificationOutboxDb = singletonOf(
  'notification_outbox',
  () => new NotificationOutboxDatabase()
);
