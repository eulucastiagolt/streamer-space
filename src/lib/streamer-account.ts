import { createHash } from 'node:crypto';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

let verifier: { issuer: string; audience: string; url: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

export async function streamerAccount(request: Request) {
  const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const issuer = process.env.STREAMER_AUTH_ISSUER?.trim();
  const audience = process.env.STREAMER_AUTH_AUDIENCE?.trim();
  const url = process.env.STREAMER_AUTH_JWKS_URL?.trim();
  if (!issuer || !audience || !url || new URL(url).protocol !== 'https:' || new URL(issuer).protocol !== 'https:') {
    throw new Error('Autenticação do Streamer Space indisponível');
  }
  if (!verifier || verifier.issuer !== issuer || verifier.audience !== audience || verifier.url !== url) {
    verifier = { issuer, audience, url, keys: createRemoteJWKSet(new URL(url), { timeoutDuration: 2500 }) };
  }
  try {
    const { payload } = await jwtVerify(token, verifier.keys, {
      issuer, audience, algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp'],
    });
    if (!payload.sub || payload.sub.length > 255) return null;
    return createHash('sha256').update(JSON.stringify([issuer, payload.sub])).digest('hex');
  } catch (error) {
    if (error instanceof errors.JOSEError && [
      'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
      'ERR_JWS_INVALID', 'ERR_JWT_INVALID', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JOSE_NOT_SUPPORTED',
    ].includes(error.code)) return null;
    throw error;
  }
}
