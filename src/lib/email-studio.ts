import { neon } from '@neondatabase/serverless';
import type { EmailContent } from './email-content.ts';
import { emailEvents, type EmailEvent, type EmailKind } from './email-events.ts';

export type EmailTemplate = { id: string; name: string; kind: EmailKind; content: EmailContent };
type Binding = { event_key: EmailEvent; template_id: string; content: EmailContent };

export const emailUuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const emailDb = () => neon(process.env.STREAMER_BENEFITS_DATABASE_URL!);

export async function emailStudio() {
  const sql = emailDb();
  const [templates, events] = await sql.transaction([
    sql`SELECT id, name, kind, content, updated_at::text AS version FROM ss_email_templates ORDER BY updated_at DESC`,
    sql`SELECT event_key, template_id, content FROM ss_email_events`,
  ]);
  return { templates: templates as (EmailTemplate & { version: string })[], events: events as Binding[] };
}

export async function saveEmailTemplate(name: string, kind: EmailKind, content: EmailContent, id?: string) {
  const sql = emailDb();
  const [row] = id
    ? await sql`UPDATE ss_email_templates SET name=${name}, content=${JSON.stringify(content)}, updated_at=now()
        WHERE id=${id} AND kind=${kind} RETURNING id`
    : await sql`INSERT INTO ss_email_templates (name,kind,content) VALUES (${name},${kind},${JSON.stringify(content)}) RETURNING id`;
  if (!row) throw Error('Template não encontrado');
  return row.id as string;
}

export async function publishEmail(event: EmailEvent, id: string) {
  const sql = emailDb();
  const [row] = await sql`INSERT INTO ss_email_events (event_key, template_id, content)
    SELECT ${event}, id, content FROM ss_email_templates WHERE id=${id} AND kind=${emailEvents[event].kind}
    ON CONFLICT (event_key) DO UPDATE SET template_id=excluded.template_id, content=excluded.content RETURNING event_key`;
  if (!row) throw Error('Template incompatível');
}

export async function resetEmail(event: EmailEvent) {
  await emailDb()`DELETE FROM ss_email_events WHERE event_key=${event}`;
}

export async function publishedEmail(event: EmailEvent) {
  const [row] = await emailDb()`SELECT content FROM ss_email_events WHERE event_key=${event}`;
  return row?.content as EmailContent | undefined;
}

export async function manageEmailTemplate(action: 'rename' | 'duplicate' | 'delete', id: string, version: string, name: string) {
  const sql = emailDb();
  if (action === 'delete') {
    const [deleted] = await sql`DELETE FROM ss_email_templates
      WHERE id=${id} AND updated_at::text=${version}
        AND NOT EXISTS (SELECT 1 FROM ss_email_events WHERE template_id=${id})
      RETURNING id`;
    return deleted;
  }
  const [template] = action === 'rename'
    ? await sql`UPDATE ss_email_templates SET name=${name}, updated_at=now()
        WHERE id=${id} AND updated_at::text=${version} RETURNING id, name, kind, updated_at::text AS version`
    : await sql`INSERT INTO ss_email_templates (name, kind, content)
        SELECT ${name}, kind, content FROM ss_email_templates WHERE id=${id} AND updated_at::text=${version}
        RETURNING id, name, kind, updated_at::text AS version`;
  return template;
}
