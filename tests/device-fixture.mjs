import assert from 'node:assert/strict';
export const deviceDatabase = 'postgres://test:test@mock.example.test/test';
export function deviceResponse(options, account, session) {
  const {query,params} = JSON.parse(options.body);
  assert.match(query, /FROM ss_device_sessions/);
  assert.deepEqual(params,[session,account]);
  return Response.json({fields:[{name:'ok',dataTypeID:23}],rows:[['1']]});
}
