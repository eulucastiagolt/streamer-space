export const feedbackCategoryIds = ['praise', 'feature', 'suggestion', 'bug', 'criticism', 'other'] as const;

export const feedbacklandBoardUrl = 'https://streamerspace.feedbackland.com';
export const feedbacklandOrgId = '14b4dfd3-ea4b-44a1-a3fb-b2eaf3441035';

export const maxFeedbackLogCharacters = 512_000;
export const maxFeedbackLogBytes = 1024 * 1024;

export const feedbackCategories = {
  bug: { label: 'Encontrei um bug', icon: '⚠' },
  feature: { label: 'Quero solicitar um novo recurso', icon: '+' },
  suggestion: { label: 'Tenho uma sugestão geral', icon: '✦' },
  praise: { label: 'Gostei de alguma coisa', icon: '♡' },
  criticism: { label: 'Algo não funcionou bem para mim', icon: '−' },
  other: { label: 'Outro assunto', icon: '…' },
} as const satisfies Record<typeof feedbackCategoryIds[number], { label: string; icon: string }>;
