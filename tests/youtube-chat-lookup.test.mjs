import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issueDesktopToken, signingKey } from '../src/lib/desktop-jwt.ts';
import { youtubeIntegration } from '../src/lib/youtube-integration.ts';
import { deviceDatabase, deviceResponse } from './device-fixture.mjs';

test('YouTube chat reuses its minimal lookup without changing the desktop video contract', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const env = {
    STREAMER_ACCOUNTS_DATABASE_URL: deviceDatabase,
    STREAMER_DEVICE_JWT_SECRET: 'a'.repeat(64),
    STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY: 'test',
  };
  const account = 'b'.repeat(64);
  const session = crypto.randomUUID();
  const token = await issueDesktopToken(account, signingKey(env), session);
  const video = 'abCdXyZ0011';
  const batch = [{ nextPageToken: 'resume', items: [{ id: 'event' }] }];
  const lookups = [];
  const streams = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.pathname === '/sql') {
      const request = JSON.parse(options.body);
      if (request.queries) {
        assert.match(request.queries[2].query, /INSERT INTO streamer_youtube_requests/);
        return Response.json({ results: [
          { fields: [], rows: [] },
          { fields: [], rows: [] },
          { fields: [{ name: 'id', dataTypeID: 25 }], rows: [['reservation']] },
        ] });
      }
      if (request.query.includes('ss_device_sessions')) return deviceResponse(options, account, session);
      assert.match(request.query, /UPDATE streamer_youtube_requests/);
      return Response.json({ fields: [], rows: [] });
    }

    assert.equal(url.hostname, 'youtube.googleapis.com');
    if (url.pathname.endsWith('/videos')) {
      lookups.push(Object.fromEntries(url.searchParams));
      const details = { activeLiveChatId: 'chat' };
      const item = url.searchParams.has('fields') ? { id: video, liveStreamingDetails: details }
        : { id: video, snippet: { title: 'Live' }, liveStreamingDetails: { ...details, concurrentViewers: '42' } };
      return Response.json({ items: [item] });
    }
    assert.equal(url.pathname, '/youtube/v3/liveChat/messages/stream');
    assert.equal(url.searchParams.get('liveChatId'), 'chat');
    streams.push(url.searchParams.get('pageToken'));
    return Response.json(batch);
  });

  const call = (operation, params) => youtubeIntegration(new Request(
    'https://streamerspace.com.br/api/v1/integrations/youtube/' + operation + '?videoId=' + video + '&' + params,
    { headers: { Authorization: 'Bearer ' + token } },
  ), operation, env);

  assert.deepEqual(await (await call('stream', 'liveChatId=chat')).json(), batch);
  t.mock.timers.tick(20_000);
  assert.deepEqual(await (await call('stream', 'liveChatId=chat&pageToken=resume')).json(), batch);
  assert.equal((await call('stream', 'liveChatId=other')).status, 404);
  assert.deepEqual(streams, [null, 'resume']);
  assert.deepEqual(lookups, [{
    id: video, part: 'liveStreamingDetails', fields: 'items(id,liveStreamingDetails(activeLiveChatId,actualEndTime))',
  }]);

  const metadata = await (await call('videos', 'id=' + video)).json();
  assert.equal(metadata.items[0].snippet.title, 'Live');
  assert.equal(metadata.items[0].liveStreamingDetails.concurrentViewers, '42');
  assert.deepEqual(lookups[1], { id: video, part: 'snippet,liveStreamingDetails' });
});
