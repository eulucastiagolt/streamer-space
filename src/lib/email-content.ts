import sanitizeHtml from 'sanitize-html';
import { convert } from 'html-to-text';
import type { TReaderDocument } from '@usewaypoint/email-builder';
import { parseWaypoint, waypointHtml } from './waypoint-document.ts';
import { renderActionEmail } from './transactional-email.ts';
import { siteOrigin } from './desktop-origin.ts';
import { buildEmailDocument, designFromLegacy, emailDesignSchema, renderEmailDesign, type EmailDesign } from './email-design.ts';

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
type LegacyEmailContent = Record<Field, string>;
export type EmailContent = (LegacyEmailContent | { subject: string; preview: string; document: TReaderDocument } | {
  subject: string;
  preview: string;
  design: EmailDesign;
}) & { campaignPath?: string; preset?: EmailEvent };
export type EmailKind = 'transactional' | 'marketing';
export type EmailEvent = keyof typeof emailEvents;

export const emailEvents = {
  'account.welcome': {
    label: 'Boas-vindas', kind: 'transactional', path: '/conta/perfil/',
    description: 'Enviado ao e-mail verificado quando uma conta é criada no primeiro acesso com o Google.',
  },
  'agency.invited': {
    label: 'Convite de agência', kind: 'transactional',
    description: 'Enviado ao cadastrar, trocar o e-mail ou renovar o convite de uma agência.',
  },
  'agency.activated': {
    label: 'Painel de agência ativado', kind: 'transactional', path: '/agencia/',
    description: 'Confirma a ativação do painel ao titular que aceitou o convite.',
  },
  'benefit.redeemed': {
    label: 'Benefício Pro resgatado', kind: 'transactional', path: '/conta/faturamento/',
    description: 'Confirma a ativação do Pro ao resgatar um cupom ou convite.',
  },
  'subscription.cancellation-confirmed': {
    label: 'Cancelamento de assinatura confirmado', kind: 'transactional', path: '/conta/faturamento/',
    description: 'Avisa o titular quando a Stripe confirma o cancelamento solicitado pelo site.',
  },
  'device.disconnected': {
    label: 'Dispositivo desconectado', kind: 'transactional', path: '/conta/dispositivos/',
    description: 'Avisa o titular quando ele desconecta um dispositivo Desktop.',
  },
  'devices.disconnected': {
    label: 'Todos os dispositivos desconectados', kind: 'transactional', path: '/conta/dispositivos/',
    description: 'Avisa o titular quando ele desconecta suas sessões Desktop de uma vez.',
  },
  'checkout.abandoned': {
    label: 'Recuperação de checkout', kind: 'marketing',
    description: 'Disponível para envio manual após a expiração de um checkout autorizado.',
  },
} as const satisfies Record<string, { label: string; kind: EmailKind; description: string; path?: string }>;

export type EmailNotificationEvent = {
  [Event in EmailEvent]: 'path' extends keyof typeof emailEvents[Event] ? Event : never;
}[EmailEvent];

export const agencyEmailContent: LegacyEmailContent = {
  subject: 'Ative o painel da sua agência no Streamer Space',
  preview: 'Use sua conta Google para acessar o painel da agência no Streamer Space.',
  title: 'Ative o painel da sua agência',
  message: 'Você recebeu um convite para administrar sua agência no Streamer Space. Para ativar o acesso, entre com a conta Google vinculada ao e-mail abaixo.',
  button: 'Ativar painel da agência',
  note: 'Se você não esperava este convite, pode ignorar este e-mail.',
};

export const recoveryEmailContent: LegacyEmailContent = {
  subject: 'Quer continuar sua assinatura do Streamer Space?',
  preview: 'Volte à sua conta para conferir os planos Pro.',
  title: 'Retome sua assinatura Pro',
  message: 'Você iniciou uma assinatura do Streamer Space. Se ainda tiver interesse, abra sua conta para consultar os planos e começar um novo checkout.',
  button: 'Ver meus planos',
  note: '',
};

export const emailPresets: Record<EmailEvent, LegacyEmailContent> = {
  'account.welcome': {
    subject: 'Boas-vindas ao Streamer Space', title: 'Sua conta está pronta',
    preview: 'Acesse sua conta e comece a configurar o Streamer Space.',
    message: 'Sua conta foi criada. Abra seu perfil para baixar o aplicativo, conectar seus dispositivos e acessar os recursos para suas lives.',
    button: 'Abrir minha conta', note: '',
  },
  'agency.invited': agencyEmailContent,
  'checkout.abandoned': recoveryEmailContent,
  'agency.activated': {
    subject: 'Seu painel de agência está ativo', title: 'Agência ativada',
    preview: 'Acesse o painel da sua agência no Streamer Space.',
    message: 'Você aceitou o convite e já pode acessar o painel da agência com sua conta Google.',
    button: 'Abrir painel', note: '',
  },
  'benefit.redeemed': {
    subject: 'Seu benefício Pro foi ativado', title: 'Benefício resgatado',
    preview: 'Confira o período do benefício na sua conta.',
    message: 'Seu resgate foi concluído. Os recursos Pro já estão disponíveis na sua conta do Streamer Space.',
    button: 'Ver meu plano', note: '',
  },
  'subscription.cancellation-confirmed': {
    subject: 'Cancelamento confirmado no Streamer Space', title: 'Cancelamento confirmado',
    preview: 'Consulte os detalhes da sua assinatura.',
    message: 'Confirmamos sua solicitação de cancelamento. Você pode consultar a data de término do acesso Pro na sua conta.',
    button: 'Ver assinatura', note: '',
  },
  'device.disconnected': {
    subject: 'Um dispositivo foi desconectado', title: 'Sessão encerrada',
    preview: 'Um dispositivo saiu da sua conta do Streamer Space.',
    message: 'Você desconectou um dispositivo do Streamer Space Desktop. Para usá-lo novamente, entre com sua conta.',
    button: 'Conferir dispositivos', note: '',
  },
  'devices.disconnected': {
    subject: 'Seus dispositivos foram desconectados', title: 'Sessões encerradas',
    preview: 'Todas as sessões do Streamer Space Desktop foram encerradas.',
    message: 'Você desconectou todos os dispositivos do Streamer Space Desktop. Para voltar a usar o aplicativo, entre novamente.',
    button: 'Conferir dispositivos', note: '',
  },
};

export function editorDocument(content: EmailContent) {
  if ('document' in content) return content.document;
  const design = 'design' in content ? content.design : designFromLegacy(content);
  const { document } = buildEmailDocument(design, '', '#acao', {});
  if (document.root.type === 'EmailLayout') {
    const preheader = document.root.data.childrenIds?.shift();
    if (preheader) delete document[preheader];
  }
  return document;
}

export function readEmailContent(data: FormData, kind: EmailKind): EmailContent {
  function readField(name: Field) {
    const raw = data.get(name);
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value.length > emailFields[name].limit || (!value && name !== 'note') ||
        (name === 'subject' && /[\r\n]/.test(value))) throw Error('Conteúdo inválido');
    return value;
  }
  const design = data.get('design');
  let content: EmailContent;
  const rawDocument = data.get('document');
  if (typeof rawDocument === 'string') {
    const document = parseWaypoint(rawDocument);
    for (const block of Object.values(document)) {
      if (block.type === 'Html' && block.data.props?.contents) {
        block.data.props.contents = sanitizeHtml(block.data.props.contents, {
          allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img'],
          allowedSchemes: ['https', 'mailto'],
          allowProtocolRelative: false,
        });
      }
    }
    content = { subject: readField('subject'), preview: readField('preview'), document };
  } else if (design === null) {
    content = Object.fromEntries(fieldNames.map(name => [name, readField(name)])) as LegacyEmailContent;
  } else {
    if (typeof design !== 'string' || design.length > 160_000) throw Error('Layout inválido');
    content = {
      subject: readField('subject'),
      preview: readField('preview'),
      design: emailDesignSchema.parse(JSON.parse(design)),
    };
  }
  const preset = data.get('event');
  if (typeof preset === 'string' && Object.hasOwn(emailEvents, preset) && emailEvents[preset as EmailEvent].kind === kind) {
    content.preset = preset as EmailEvent;
  }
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
  if ('document' in content) {
    const html = waypointHtml(content.document, content.preview, url, options);
    const text = convert(html, { wordwrap: false, selectors: [{ selector: 'div[style*="display:none"]', format: 'skip' }] });
    return { subject: content.subject, html, text };
  }
  if ('design' in content) {
    return { subject: content.subject, ...renderEmailDesign(content.design, content.preview, url, options) };
  }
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
