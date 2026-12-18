import { Buffer } from 'node:buffer';
import { SignJWT, jwtVerify, errors } from 'jose';
import { activeDeviceSession } from './device-sessions.ts';

const issuer = 'urn:streamer-space:desktop';
const audience = 'urn:streamer-space:api';
export const desktopType = 'ss-desktop+jwt';

export function signingKey(env = process.env) {
  const secret = env.STREAMER_DEVICE_JWT_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) throw Error('Chave desktop indisponível');
  return Buffer.from(secret, 'hex');
}

export function issueDesktopToken(id: string, key: Uint8Array, sessionId: string) {
  return new SignJWT({ sid: sessionId }).setProtectedHeader({ alg: 'HS256', typ: desktopType })
    .setIssuer(issuer).setAudience(audience).setSubject(id).setIssuedAt()
    .setExpirationTime('15m').sign(key);
}

export async function desktopIdentity(token: string, env = process.env) {
  try {
    const { payload } = await jwtVerify(token, signingKey(env), {
      issuer, audience, algorithms: ['HS256'], typ: desktopType,
      requiredClaims: ['sub', 'iat', 'exp', 'sid'], maxTokenAge: '15m',
    });
    if (!payload.sub || !/^[a-f0-9]{64}$/.test(payload.sub)) return null;
    if (typeof payload.sid !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(payload.sid) ||
        !await activeDeviceSession(payload.sub, payload.sid, env)) return null;
    // The authenticated web session already applied STREAMER_ACCOUNT_ALIASES.
    return { id: payload.sub, sessionId: payload.sid, expiresAt: payload.exp! * 1000 };
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
}
