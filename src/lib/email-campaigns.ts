import { campaignDestination, renderEmail } from './email-content.ts';
import { emailDb, emailUuid, type EmailTemplate } from './email-studio.ts';

export function campaignsConfigured() {
  return !!(process.env.RESEND_MARKETING_API_KEY && process.env.RESEND_MARKETING_FROM_EMAIL &&
    emailUuid.test(process.env.RESEND_MARKETING_SEGMENT_ID ?? ''));
}

async function broadcast(path: string, data?: object) {
  const response = await fetch('https://api.resend.com/broadcasts' + path, {
    method: data ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
    headers: { Authorization: 'Bearer ' + process.env.RESEND_MARKETING_API_KEY, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
  });
  if (!response.ok) throw Error('Falha no Resend Broadcasts');
  return response.json();
}

export function listCampaigns() {
  return emailDb()`SELECT id,name,resend_id,created_at,attempted_at,sent_at FROM ss_email_campaigns ORDER BY created_at DESC LIMIT 100`;
}

export async function createCampaign(template: EmailTemplate, name: string) {
  if (template.kind !== 'marketing' || !campaignsConfigured()) throw Error('Campanha indisponível');
  const segment = process.env.RESEND_MARKETING_SEGMENT_ID!;
  const unsubscribe = '{{{RESEND_UNSUBSCRIBE_URL}}}';
  if (Object.values(template.content).some(value => value.includes('{{'))) throw Error('Variável de campanha reservada');
  const { subject, html, text } = renderEmail(template.content, campaignDestination(template.content.campaignPath).href, { unsubscribe });
  const result = await broadcast('', {
    name, from: process.env.RESEND_MARKETING_FROM_EMAIL, segment_id: segment,
    subject, html, text,
  });
  if (typeof result.id !== 'string' || !emailUuid.test(result.id)) throw Error('Campanha não confirmada pelo Resend');
  await emailDb()`INSERT INTO ss_email_campaigns (name,resend_id,segment_id) VALUES (${name},${result.id},${segment})`;
}

export async function sendCampaign(id: string) {
  if (!campaignsConfigured()) throw Error('Campanha indisponível');
  const segment = process.env.RESEND_MARKETING_SEGMENT_ID!;
  const sql = emailDb();
  const [campaign] = await sql`SELECT resend_id FROM ss_email_campaigns WHERE id=${id} AND segment_id=${segment} AND attempted_at IS NULL`;
  if (!campaign) throw Error('Campanha indisponível');
  const remote = await broadcast('/' + campaign.resend_id);
  if (remote.segment_id !== segment || remote.status !== 'draft' ||
      !remote.html?.includes('{{{RESEND_UNSUBSCRIBE_URL}}}')) throw Error('Campanha alterada no Resend');
  const [claimed] = await sql`UPDATE ss_email_campaigns SET attempted_at=now()
    WHERE id=${id} AND attempted_at IS NULL RETURNING id`;
  if (!claimed) throw Error('Campanha já processada');
  const sent = await broadcast('/' + campaign.resend_id + '/send', {});
  if (sent.id !== campaign.resend_id) throw Error('Disparo não confirmado pelo Resend');
  await sql`UPDATE ss_email_campaigns SET sent_at=now() WHERE id=${id}`;
}
