import { createHash } from 'node:crypto';
import { createRemoteJWKSet, decodeProtectedHeader, errors, jwtVerify } from 'jose';
import { desktopIdentity, desktopType } from './desktop-jwt.ts';
import { desktopOrigin } from './desktop-origin.ts';

let verifier: { issuer: string; audience: string; url: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

export function webAccountIssuer() {
  return process.env.STREAMER_WEB_AUTH_ISSUER?.trim() || process.env.STREAMER_AUTH_ISSUER?.trim();
}

export function accountId(issuer: string, subject: string, env = process.env) {
  const id = createHash('sha256').update(JSON.stringify([issuer, subject])).digest('hex');
  const aliases = JSON.parse(env.STREAMER_ACCOUNT_ALIASES || '{}');
  if (!Object.hasOwn(aliases, id)) return id;
  const legacy = aliases[id];
  if (typeof legacy !== 'string' || !/^[0-9a-f]{64}$/.test(legacy) ||
      Object.values(aliases).filter(value => value === legacy).length !== 1 || Object.hasOwn(aliases, legacy)) {
    throw new Error('Vínculo de conta inválido');
  }
  return legacy;
}

export async function streamerAccount(request: Request) {
  return (await streamerIdentity(request))?.id ?? null;
}

export async function streamerIdentity(request: Request, env = process.env, dev = import.meta.env?.DEV === true) {
  const token = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  try {
    if (decodeProtectedHeader(token).typ === desktopType) {
      return desktopOrigin(new URL(request.url), dev) ? desktopIdentity(token, env) : null;
    }
  } catch { return null; }
  return verifyStreamerToken(token, env);
}

export async function verifyStreamerToken(token: string, env = process.env) {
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
      issuer, audience,
      algorithms: ['RS256', 'ES256', 'EdDSA'], requiredClaims: ['sub', 'exp'],
    });
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255 || typeof payload.exp !== 'number') return null;
    return {
      id: accountId(issuer, payload.sub, env),
      expiresAt: payload.exp * 1000,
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
