import { streamerIdentity } from './streamer-account.ts';
import { reserveYoutubeRequest } from './youtube-limits.ts';

const noStore = { 'Cache-Control': 'no-store' };
const provider = 'https://youtube.googleapis.com/youtube/v3/';
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const opaqueParameter = /^[A-Za-z0-9_.~+\/=-]+$/;

type YoutubeVideo = {
  id?: string;
  liveStreamingDetails?: { activeLiveChatId?: string; actualEndTime?: string };
};

type VideosResponse = { items?: YoutubeVideo[] };
type YoutubeOperation = 'videos' | 'stream';

class YoutubeError extends Error {
  constructor(readonly code: number, readonly status: string, readonly reasons: string[], readonly retryAfter?: string) {
    super(status);
  }

  toResponse() {
    const headers = new Headers(noStore);
    if (this.retryAfter) headers.set('Retry-After', this.retryAfter);
    return Response.json({
      error: { code: this.code, status: this.status, errors: this.reasons.map(reason => ({ reason })) },
    }, { status: this.code, headers });
  }
}

function providerUnavailable(reason = 'youtubeUnavailable') {
  return new YoutubeError(503, 'UNAVAILABLE', [reason]);
}

function parseQuery(request: Request, operation: YoutubeOperation) {
  const url = new URL(request.url);
  const query = url.searchParams;
  const videoId = query.get('videoId') ?? '';
  const liveChatId = query.get('liveChatId') ?? '';
  const pageToken = query.get('pageToken');
  if (url.search.length > 8_192 || !videoIdPattern.test(videoId) || query.getAll('videoId').length !== 1 ||
      (operation === 'videos' && (query.get('id') !== videoId || query.getAll('id').length !== 1)) ||
      (operation === 'stream' && (
        query.getAll('liveChatId').length !== 1 || liveChatId.length > 512 || !opaqueParameter.test(liveChatId) ||
        query.getAll('pageToken').length > 1 ||
        (pageToken !== null && (pageToken.length > 4_096 || !opaqueParameter.test(pageToken)))
      ))) {
    throw new YoutubeError(400, 'INVALID_ARGUMENT', ['invalidParameter']);
  }
  return { videoId, liveChatId, pageToken };
}

async function googleRequest(path: string, params: Record<string, string>, key: string, signal: AbortSignal) {
  const url = new URL(path, provider);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    headers: { 'X-Goog-Api-Key': key },
    redirect: 'error',
    signal,
  });
  if (response.ok) return response;

  const data = await response.json().catch(() => null);
  const error = (Array.isArray(data) ? data[0] : data)?.error;
  const reasons: string[] = Array.isArray(error?.errors) ? error.errors.flatMap((entry: { reason?: unknown }) =>
    typeof entry?.reason === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(entry.reason) ? [entry.reason] : []) : [];
  const serverCredentials = /^(?:keyInvalid|keyExpired|accessNotConfigured|ipRefererBlocked|forbiddenForNonOauth|API_KEY_\w+|SERVICE_DISABLED|CONSUMER_INVALID)$/i;
  if (response.status === 401 || reasons.some(reason => serverCredentials.test(reason)) ||
      (Array.isArray(error?.details) && error.details.some((detail: { reason?: unknown }) =>
        typeof detail?.reason === 'string' && serverCredentials.test(detail.reason)))) {
    throw providerUnavailable('youtubeCredentialsUnavailable');
  }
  const rateLimited = response.status === 429 ||
    reasons.some(reason => /^(rateLimitExceeded|userRateLimitExceeded)$/i.test(reason));
  const code = rateLimited ? 429 : response.status;
  if (code < 400 || code > 599) throw providerUnavailable();
  const status = typeof error?.status === 'string' && /^[A-Z_]{1,40}$/.test(error.status)
    ? error.status : rateLimited ? 'RESOURCE_EXHAUSTED' : 'UNKNOWN';
  const retryAfter = response.headers.get('Retry-After');
  throw new YoutubeError(code, status, reasons, rateLimited && /^\d{1,5}$/.test(retryAfter ?? '') ? retryAfter! : undefined);
}

const videos = new Map<string, { data: VideosResponse; fetchedAt: number; full: boolean }>();

async function videoMetadata(videoId: string, key: string, signal: AbortSignal, operation: YoutubeOperation) {
  const full = operation === 'videos';
  const cached = videos.get(videoId);
  if (cached && (!full || cached.full)) {
    const details = cached.data.items?.find(item => item.id === videoId)?.liveStreamingDetails;
    const ttl = !full && details?.activeLiveChatId && !details.actualEndTime ? 60_000 : 15_000;
    if (Date.now() - cached.fetchedAt < ttl) return cached.data;
  }

  const params: Record<string, string> = full
    ? { id: videoId, part: 'snippet,liveStreamingDetails' }
    : { id: videoId, part: 'liveStreamingDetails', fields: 'items(id,liveStreamingDetails(activeLiveChatId,actualEndTime))' };
  const response = await googleRequest('videos', params, key, AbortSignal.any([signal, AbortSignal.timeout(5_000)]));
  const data: VideosResponse = await response.json();
  if (!Array.isArray(data?.items)) throw providerUnavailable();
  if (videos.size >= 128 && !videos.has(videoId)) videos.delete(videos.keys().next().value!);
  videos.set(videoId, { data, fetchedAt: Date.now(), full });
  return data;
}

function relayChat(body: ReadableStream<Uint8Array>, controller: AbortController, release: () => Promise<void>) {
  const reader = body.getReader();
  let released: Promise<void> | undefined;
  const finish = () => released ??= release();
  const stream = new ReadableStream<Uint8Array>({
    async pull(output) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          await finish();
          output.close();
        } else {
          output.enqueue(value);
        }
      } catch (error) {
        await finish();
        output.error(error);
      }
    },
    async cancel() {
      controller.abort();
      await Promise.all([reader.cancel().catch(() => {}), finish()]);
    },
  });
  return new Response(stream, { headers: { ...noStore, 'Content-Type': 'application/json; charset=utf-8' } });
}

export async function youtubeIntegration(request: Request, operation: YoutubeOperation, env = process.env) {
  try {
    const account = await streamerIdentity(request, env);
    if (!account) throw new YoutubeError(401, 'UNAUTHENTICATED', ['authenticationRequired']);

    const { videoId, liveChatId, pageToken } = parseQuery(request, operation);
    const key = env.STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY?.trim();
    if (!key) throw providerUnavailable('youtubeCredentialsUnavailable');
    const remainingSession = account.expiresAt - Date.now();
    if (remainingSession <= 0) throw new YoutubeError(401, 'UNAUTHENTICATED', ['authenticationRequired']);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(remainingSession, 32_000))]);
    signal.throwIfAborted();

    const reservation = await reserveYoutubeRequest(account.id, videoId, operation === 'stream', env);
    if (!reservation) throw new YoutubeError(429, 'RESOURCE_EXHAUSTED', ['rateLimitExceeded'], '5');

    let relaying = false;
    try {
      const data = await videoMetadata(videoId, key, signal, operation);
      signal.throwIfAborted();
      if (operation === 'videos') return Response.json(data, { headers: noStore });

      const video = data.items?.find(item => item.id === videoId);
      if (!video) throw new YoutubeError(404, 'NOT_FOUND', ['videoNotFound']);
      const details = video.liveStreamingDetails;
      if (details?.actualEndTime) throw new YoutubeError(403, 'PERMISSION_DENIED', ['liveChatEnded']);
      if (!details?.activeLiveChatId) throw new YoutubeError(403, 'PERMISSION_DENIED', ['liveChatDisabled']);
      if (details.activeLiveChatId !== liveChatId) throw new YoutubeError(404, 'NOT_FOUND', ['liveChatNotFound']);

      const controller = new AbortController();
      const upstream = await googleRequest('liveChat/messages/stream', {
        liveChatId,
        alt: 'json',
        part: 'id,snippet,authorDetails',
        profileImageSize: '32',
        maxResults: '200',
        ...(pageToken ? { pageToken } : {}),
      }, key, AbortSignal.any([signal, controller.signal]));
      if (!upstream.body) throw providerUnavailable();
      const response = relayChat(upstream.body, controller, reservation.release);
      relaying = true;
      return response;
    } finally {
      if (!relaying) await reservation.release();
    }
  } catch (error) {
    return (error instanceof YoutubeError ? error : providerUnavailable()).toResponse();
  }
}
