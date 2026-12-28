export function diagnose(stage: string, error: unknown, source: 'account/me' | 'account/page' = 'account/me') {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const message = error instanceof Error ? error.message : '';
  const reason =
    typeof code === 'string' && /^(?:[0-9]{2}[A-Z0-9]{3}|P0001|ECONNRESET|ETIMEDOUT|ENOTFOUND)$/.test(code)
      ? code
      : ([
          'Checkout incompatível',
          'Falha na consulta à Stripe',
          'Assinatura inválida',
          'Conta inválida',
          'Resposta inválida da Stripe',
          'Conflito na confirmação',
        ].find((value) => value === message) ??
        (error instanceof TypeError
          ? 'TypeError'
          : error instanceof SyntaxError
            ? 'SyntaxError'
            : error instanceof Error && error.name === 'TimeoutError'
              ? 'TimeoutError'
              : 'unexpected'));
  console.error('[' + source + ']', { stage, reason });
}
