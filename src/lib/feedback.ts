export const feedbackCategoryIds = ['praise', 'feature', 'suggestion', 'bug', 'criticism', 'other'] as const;

export const feedbacklandBoardUrl = 'https://streamerspace.feedbackland.com';
export const feedbacklandOrgId = '14b4dfd3-ea4b-44a1-a3fb-b2eaf3441035';

export function validIdeaUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(feedbacklandBoardUrl + '/') &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.slice(feedbacklandBoardUrl.length + 1));
}

export const maxFeedbackBodyBytes = 4 * 1024 * 1024;
export const feedbackBodyTooLarge = 'O envio excede 4 MiB. Se você colou um log, selecione um trecho menor.';

export const feedbackCategories = {
  bug: { label: 'Encontrei um bug', icon: '⚠' },
  feature: { label: 'Quero solicitar um novo recurso', icon: '+' },
  suggestion: { label: 'Tenho uma sugestão geral', icon: '✦' },
  praise: { label: 'Gostei de alguma coisa', icon: '♡' },
  criticism: { label: 'Algo não funcionou bem para mim', icon: '−' },
  other: { label: 'Outro assunto', icon: '…' },
} as const satisfies Record<typeof feedbackCategoryIds[number], { label: string; icon: string }>;
