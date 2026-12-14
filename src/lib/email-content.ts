import { renderActionEmail } from './transactional-email.ts';
import { siteOrigin } from './desktop-origin.ts';

export const emailFields = {
  subject: { label: 'Assunto', limit: 160 },
  preview: { label: 'Prévia na caixa de entrada', limit: 180 },
  title: { label: 'Título', limit: 120 },
  message: { label: 'Mensagem', limit: 3000 },
  button: { label: 'Texto do botão', limit: 60 },
  note: { label: 'Nota abaixo do botão', limit: 400 },
} as const;

type Field = keyof typeof emailFields;
export const fieldNames = Object.keys(emailFields) as Field[];
export type EmailContent = Record<Field, string> & { campaignPath?: string };
export type EmailKind = 'transactional' | 'marketing';
export type EmailEvent = keyof typeof emailEvents;

export const emailEvents = {
  'agency.invited': { label: 'Convite de agência', kind: 'transactional' },
  'checkout.abandoned': { label: 'Recuperação de checkout', kind: 'marketing' },
} as const satisfies Record<string, { label: string; kind: EmailKind }>;

export const agencyEmailContent: EmailContent = {
  subject: 'Ative o painel da sua agência no Streamer Space',
  preview: 'Use sua conta Google para acessar o painel da agência no Streamer Space.',
  title: 'Ative o painel da sua agência',
  message: 'Você recebeu um convite para administrar sua agência no Streamer Space. Para ativar o acesso, entre com a conta Google vinculada ao e-mail abaixo.',
  button: 'Ativar painel da agência',
  note: 'Se você não esperava este convite, pode ignorar este e-mail.',
};

export const recoveryEmailContent: EmailContent = {
  subject: 'Quer continuar sua assinatura do Streamer Space?',
  preview: 'Volte à sua conta para conferir os planos Pro.',
  title: 'Retome sua assinatura Pro',
  message: 'Você iniciou uma assinatura do Streamer Space. Se ainda tiver interesse, abra sua conta para consultar os planos e começar um novo checkout.',
  button: 'Ver meus planos',
  note: '',
};

export function readEmailContent(data: FormData, kind: EmailKind): EmailContent {
  const values = fieldNames.map(name => {
    const raw = data.get(name);
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value.length > emailFields[name].limit || (!value && name !== 'note') ||
        (name === 'subject' && /[\r\n]/.test(value))) throw Error('Conteúdo inválido');
    return [name, value];
  });
  const content = Object.fromEntries(values) as EmailContent;
  const path = data.get('campaignPath');
  if (kind === 'marketing' && typeof path === 'string' && path.trim()) {
    content.campaignPath = campaignDestination(path).href.slice(siteOrigin.length);
  }
  return content;
}

export function campaignDestination(path = '/planos/comparar/') {
  const relative = path.trim();
  const url = URL.parse(relative, siteOrigin);
  if (!relative.startsWith('/') || relative.length > 300 || url?.origin !== siteOrigin || url.username || url.password) {
    throw Error('Use o caminho de uma página do Streamer Space');
  }
  return url;
}

export function renderEmail(content: EmailContent, url: string, options: { agencyEmail?: string; unsubscribe?: string } = {}) {
  const { subject, preview, title, message, button, note } = content;
  const agencyNote = 'O convite expira em 48 horas e só pode ser usado uma vez.';
  return {
    subject,
    ...renderActionEmail({
      preview, title, message,
      account: options.agencyEmail ? { label: 'Conta Google do convite', email: options.agencyEmail } : undefined,
      action: { label: button, url },
      note: options.agencyEmail ? [agencyNote, note].filter(Boolean).join(' ') : note,
      unsubscribe: options.unsubscribe,
    }),
  };
}
