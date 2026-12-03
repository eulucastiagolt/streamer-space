export const feedbackCategoryIds = ['praise', 'suggestion', 'bug', 'criticism', 'other'] as const;

export const feedbackCategories = {
  bug: { label: 'Encontrei um bug', icon: '⚠' },
  suggestion: { label: 'Tenho uma sugestão', icon: '✦' },
  praise: { label: 'Gostei de alguma coisa', icon: '♡' },
  criticism: { label: 'Algo não funcionou bem para mim', icon: '−' },
  other: { label: 'Outro assunto', icon: '…' },
} as const satisfies Record<typeof feedbackCategoryIds[number], { label: string; icon: string }>;
