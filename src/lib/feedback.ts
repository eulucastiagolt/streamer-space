export const feedbackCategoryIds = ['praise', 'suggestion', 'bug', 'criticism', 'other'] as const;

export const feedbackCategories = {
  bug: { label: 'Encontrei um bug', discord: 'Bug', icon: '⚠' },
  suggestion: { label: 'Tenho uma sugestão', discord: 'Sugestão', icon: '✦' },
  praise: { label: 'Gostei de alguma coisa', discord: 'Elogio', icon: '♡' },
  criticism: { label: 'Algo não funcionou bem para mim', discord: 'Crítica', icon: '−' },
  other: { label: 'Outro assunto', discord: 'Outro assunto', icon: '…' },
} as const satisfies Record<typeof feedbackCategoryIds[number], { label: string; discord: string; icon: string }>;
