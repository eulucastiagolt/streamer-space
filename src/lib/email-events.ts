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
