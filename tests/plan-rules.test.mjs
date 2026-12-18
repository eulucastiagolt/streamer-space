import test from 'node:test';
import assert from 'node:assert/strict';
import { planRules } from '../src/lib/plan-rules.ts';

const { free, pro } = planRules;
test('independent active quotas', () => {
  const fits = (actions, events) => actions <= free.activeActions && events <= free.activeEvents;
  assert.ok(fits(7, 7));
  assert.ok(!fits(8, 0));
  assert.ok(!fits(0, 8));
});
test('account-wide presets and application scope', () => {
  assert.deepEqual([free.presetsPerAccount, free.presetScope], [3, 'current']);
  assert.deepEqual([pro.presetsPerAccount, pro.presetScope], ['unlimited', 'any']);
});
test('limits and Pro eligibility', () => {
  for (const [key, value] of Object.entries({
    screens: 3, activeScreens: 3, scenes: 2, soundAlerts: 7, chatbotCommands: 7, interactionsPerModGame: 5,
  })) {
    assert.equal(free[key], value);
    assert.equal(pro[key], 'unlimited');
  }
  for (const key of ['activeActions', 'activeEvents']) assert.equal(pro[key], 'unlimited');
  for (const key of ['multiChatCss','premiumOverlays','video','lottie','giftJar','voiceImport']) {
    assert.equal(free[key], false);
    assert.equal(pro[key], true);
  }
  assert.equal(free.accountsPerPlatform, 1);
  assert.equal(free.giftCounters, 2);
  assert.equal(pro.accountsPerPlatform, 'multiple');
  assert.equal(pro.giftCounters, 'multiple');
  for (const rules of [free, pro]) {
    assert.equal(rules.localEventsApi, 'unlimited');
    assert.equal(rules.localTtsDaily, 'unlimited');
    assert.ok(rules.points && rules.links);
  }
});
