import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quotaLevel, ttsUsage, youtubeEstimate, youtubeUsage} from '../src/lib/google-usage.ts';
import {deviceDatabase} from './device-fixture.mjs';

test('Each stream includes one video lookup plus five stream units',()=>{
  assert.deepEqual(youtubeEstimate(4,3),{videos:4,streams:3,used:19,limit:10000,remaining:9981});
  assert.equal(youtubeEstimate(4,3,15).remaining,0);
  assert.equal(youtubeEstimate(0,0).remaining,10000);
});

test('Quota alerts start at 80%, 95% and 100% of the limit', () => {
  assert.equal(quotaLevel(799, 1000), 'ok');
  assert.equal(quotaLevel(800, 1000), 'warning');
  assert.equal(quotaLevel(949, 1000), 'warning');
  assert.equal(quotaLevel(950, 1000), 'critical');
  assert.equal(quotaLevel(999, 1000), 'critical');
  assert.equal(quotaLevel(1000, 1000), 'limit');
  assert.equal(quotaLevel(1100, 1000), 'limit');
  assert.equal(quotaLevel(0, 0), 'limit');
});

test('History retains older usage without using it for the current period', async (t) => {
  const database = process.env.STREAMER_ACCOUNTS_DATABASE_URL;
  const quota = process.env.YOUTUBE_DAILY_QUOTA;
  process.env.STREAMER_ACCOUNTS_DATABASE_URL = deviceDatabase;
  process.env.YOUTUBE_DAILY_QUOTA = '100';
  t.after(() => {
    if (database === undefined) delete process.env.STREAMER_ACCOUNTS_DATABASE_URL;
    else process.env.STREAMER_ACCOUNTS_DATABASE_URL = database;
    if (quota === undefined) delete process.env.YOUTUBE_DAILY_QUOTA;
    else process.env.YOUTUBE_DAILY_QUOTA = quota;
  });
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('ss_tts_monthly')) return Response.json({
      fields: [
        { name: 'period', dataTypeID: 25 },
        { name: 'current_period', dataTypeID: 16 },
        { name: 'reserved', dataTypeID: 23 },
      ],
      rows: [['2026-11-01', 'f', '3200']],
    });
    assert.match(query, /ss_youtube_daily/);
    return Response.json({
      fields: [
        { name: 'period', dataTypeID: 25 },
        { name: 'videos', dataTypeID: 20 },
        { name: 'streams', dataTypeID: 20 },
      ],
      rows: [['2026-12-15', '0', '0'], ['2026-12-13', '70', '12']],
    });
  });

  assert.deepEqual(await ttsUsage(), {
    current: null,
    history: [{ period: '2026-11-01', used: 3200 }],
  });
  assert.deepEqual(await youtubeUsage(), {
    current: { videos: 0, streams: 0, used: 0, limit: 100, remaining: 100 },
    history: [{ period: '2026-12-15', used: 0 }, { period: '2026-12-13', used: 130 }],
  });
});
