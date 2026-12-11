import { createHash } from 'node:crypto';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

let verifier: { issuer: string; audience: string; url: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

export async function streamerAccount(request: Request) {
  return (await streamerIdentity(request))?.id ?? null;
}

export async function streamerIdentity(request: Request, env = process.env) {
  const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  return verifyStreamerToken(token, undefined, env);
}

export async function verifyStreamerToken(token: string, login?: { clientId: string; nonce: string }, env = process.env) {
  const issuer = env.STREAMER_AUTH_ISSUER?.trim();
  const audience = env.STREAMER_AUTH_AUDIENCE?.trim();
  const url = env.STREAMER_AUTH_JWKS_URL?.trim();
  if (!issuer || !audience || !url || new URL(url).protocol !== 'https:' || new URL(issuer).protocol !== 'https:') {
    throw new Error('Autenticação do Streamer Space indisponível');
  }
  if (!verifier || verifier.issuer !== issuer || verifier.audience !== audience || verifier.url !== url) {
    verifier = { issuer, audience, url, keys: createRemoteJWKSet(new URL(url), { timeoutDuration: 2500 }) };
  }
  try {
    const { payload } = await jwtVerify(token, verifier.keys, {
      issuer, audience: login?.clientId ?? audience,
      algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp'],
    });
    if (!payload.sub || payload.sub.length > 255 || typeof payload.exp !== 'number' ||
      (login && (payload.nonce !== login.nonce || (payload.azp !== undefined && payload.azp !== login.clientId)))) return null;
    return {
      id: createHash('sha256').update(JSON.stringify([issuer, payload.sub])).digest('hex'),
      expiresAt: payload.exp * 1000,
      name: login && typeof payload.name === 'string' ? payload.name.slice(0, 160) : undefined,
      email: login && typeof payload.email === 'string' && payload.email.length <= 320 ? payload.email : undefined,
      emailVerified: !!login && payload.email_verified === true,
      provider: login ? payload.sub.split('|', 1)[0] : undefined,
    };
  } catch (error) {
    if (error instanceof errors.JOSEError && [
      'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
      'ERR_JWS_INVALID', 'ERR_JWT_INVALID', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JOSE_NOT_SUPPORTED',
    ].includes(error.code)) return null;
    throw error;
  }
}

export const freePlan = { id: 'free', name: 'Grátis' } as const;
