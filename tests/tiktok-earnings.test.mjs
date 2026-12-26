import { earningsDetail } from '../src/lib/tiktok-earnings.ts';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
test('Dólares sobre o total de diamantes do período', () => {
  assert.equal(earningsDetail(0), 'US$ 0,00 · 0 diamantes');
  assert.equal(earningsDetail(1), 'US$ 0,00 · 1 diamante');
  assert.equal(earningsDetail(50), 'US$ 0,20 · 50 diamantes');
  assert.equal(earningsDetail(100), 'US$ 0,39 · 100 diamantes');
  assert.equal(earningsDetail(2672), 'US$ 10,42 · 2.672 diamantes');
});

test(
  'Ganhos do TikTok no PostgreSQL local e no handler Netlify',
  { skip: !process.env.PGLITE_MODULE },
  async (t) => {
    const { PGlite } = await import(process.env.PGLITE_MODULE);
    const db = new PGlite();
    const file = (name) => readFileSync('db/' + name + '.sql', 'utf8');
    const mig = file('migrations/035-tiktok-earnings') + file('migrations/036-tiktok-exchange');
    await db.exec(
      'create role streamer_accounts_runtime;' +
        file('migrations/028-tiktok-live') +
        mig +
        mig +
        'set role streamer_accounts_runtime;',
    );
    process.env.STREAMER_ACCOUNTS_DATABASE_URL = 'postgres://test:test@mock.example.test/test';
    t.after(() => db.close());
    t.mock.method(globalThis, 'fetch', async (_, options) => {
      const payload = JSON.parse(options.body);
      const queries = payload.queries ?? [payload];
      if (payload.query?.includes('ss_device_sessions'))
        return Response.json({ fields: [{ name: 'ok', dataTypeID: 23 }], rows: [['1']] });
      const results = await db.transaction(async (tx) => {
        const out = [];
        for (const { query, params } of queries) {
          const r = await tx.query(
            query,
            params.map((v) => (v === 'true' ? true : v === 'false' ? false : v)),
            { rowMode: 'array' },
          );
          out.push({ ...r, rows: r.rows.map((row) => row.map((v) => (v == null ? null : String(v)))) });
        }
        return out;
      });
      return Response.json(payload.queries ? { results } : results[0]);
    });
    const { changeLive } = await import(process.cwd() + '/src/lib/tiktok-live.ts');
    const { syncEarnings } = await import(process.cwd() + '/src/lib/tiktok-earnings.ts');
    const a = 'a'.repeat(64),
      b = 'b'.repeat(64);
    for (const id of [a, b]) assert.equal((await changeLive(id, 'canal', 0, 'pro')).status, 200);
    const sync = (id, entries = [], revision = 1) =>
      syncEarnings(id, { username: ' @CANAL ', revision, entries }, Date.parse('2026-12-21T03:00Z'));
    const item = { sessionId: 'abc', date: '2026-12-21', coins: 100, microsPerCoin: 28400 };
    const entries = [
      item,
      { ...item, coins: 200, microsPerCoin: 1 },
      { ...item, date: '2026-12-20' },
      { ...item, date: '2026-11-30' },
      { ...item, date: '2025-12-31' },
      { ...item, sessionId: 'b', microsPerCoin: 50 },
    ];
    for (const batch of [entries, entries, [item], []])
      assert.deepEqual((await sync(a, batch)).body, {
        date: item.date, usdMicrosPerCoin: 3900,
        dayCents: 569,
        monthCents: 853,
        yearCents: 1137,
        dayCoins: 300,
        monthCoins: 400,
        yearCoins: 500,
      });
    const beforeMidnight = await syncEarnings(a, { username: 'canal', revision: 1, entries: [] },
      Date.parse('2026-12-21T02:59:59Z'));
    assert.equal(beforeMidnight.body.date, '2026-12-20');
    assert.equal(beforeMidnight.body.dayCoins, 100);
    assert.deepEqual((await sync(b)).body, {
      date: item.date, usdMicrosPerCoin: 3900, dayCents: 0, monthCents: 0, yearCents: 0, dayCoins: 0, monthCoins: 0, yearCoins: 0,
    });
    const modern = { sessionId: 'new', date: item.date, coins: 100, usdBrlMicros: 5680000 };
    assert.equal((await sync(b, [modern])).body.dayCents, 222);
    assert.equal((await sync(b, [{ ...modern, usdBrlMicros: 6000000, coins: 200 }])).body.dayCents, 443);
    assert.equal((await sync(b, [{ ...modern, date: '2026-12-20', usdBrlMicros: 6000000 }])).body.monthCents, 677);
    await db.exec('reset role;' + file('rollback/036-tiktok-exchange') + mig + 'set role streamer_accounts_runtime;');
    assert.equal((await sync(b)).body.monthCents, 677);
    await changeLive(b, 'other', 1, 'pro', undefined, true);
    assert.equal((await changeLive(a, 'novo', 1, 'pro')).status, 409);
    assert.equal((await changeLive(a, 'Canal', 1, 'pro')).body.revision, 1);
    assert.equal((await sync(a)).body.dayCents, 569);
    for (const bad of [
      { date: '2026-02-29' },
      { date: '2026-12-22' },
      { coins: 0 },
      { coins: 1.5 },
      { sessionId: '' },
      { microsPerCoin: -1 },
    ])
      assert.equal((await sync(a, [item, { ...item, ...bad }])).status, 422);
    await Promise.all([sync(a, entries), changeLive(a, 'novo', 1, 'pro', undefined, true)]);
    assert.equal((await changeLive(a, 'canal', 2, 'pro', undefined, true)).body.revision, 3);
    assert.equal((await sync(a, entries)).status, 409);
    assert.equal((await sync(a, [], 3)).body.yearCents, 0);
    assert.equal((await db.query('select * from ss_tiktok_earnings')).rows.length, 0);
    await db.exec('reset role;' + file('rollback/035-tiktok-earnings') + mig);

    await db.exec(
      'create table ss_device_limits(bucket text primary key, attempts integer, resets_at timestamptz)',
    );
    const { issueDesktopToken } = await import(process.cwd() + '/src/lib/desktop-jwt.ts');
    const key = Buffer.alloc(32, 1);
    process.env.STREAMER_DEVICE_JWT_SECRET = key.toString('hex');
    const token = await issueDesktopToken(a, key, crypto.randomUUID());
    const { createHandler } = await import(process.cwd() + '/.netlify/build/entry.mjs');
    const handler = createHandler({});
    const call = async (status, entries = [], auth = token) => {
      const res = await handler(
        new Request('https://streamerspace.com.br/api/v1/account/tiktok-live/earnings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
          body: JSON.stringify({ username: 'canal', revision: 3, entries }),
        }),
        { ip: '192.0.2.1' },
      );
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      assert.equal(res.status, status);
      return res.json();
    };
    await call(401, [], 'invalid');
    await call(422, Array(101).fill(item));
    await call(422, ['a'.repeat(33000)]);
    const { date } = await call(200);
    const locked = {date,usdMicrosPerCoin:3900,historyLocked:true};
    for (const entries of [[{...item,date}],[],[{...item,date}]]) assert.deepEqual(await call(200,entries),locked);
    await db.exec(`CREATE TABLE ss_affiliates(account_id text,pro_until timestamptz);
      INSERT INTO ss_affiliates VALUES('${a}',now()+interval '1 day')`);
    assert.deepEqual(await call(200, [{ ...item, date }]), {
      date, usdMicrosPerCoin: 3900, dayCents: 284, monthCents: 284, yearCents: 284, dayCoins: 100, monthCoins: 100, yearCoins: 100,
    });
    for (let i = 7; i < 30; i++) await call(200);
    await call(429);
  },
);
