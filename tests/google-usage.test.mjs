import {test} from 'node:test';
import assert from 'node:assert/strict';
import {youtubeEstimate} from '../src/lib/google-usage.ts';

test('Each stream includes one video lookup plus five stream units',()=>{
  assert.deepEqual(youtubeEstimate(4,3),{videos:4,streams:3,used:19,limit:10000,remaining:9981});
  assert.equal(youtubeEstimate(4,3,15).remaining,0);
  assert.equal(youtubeEstimate(0,0).remaining,10000);
});
