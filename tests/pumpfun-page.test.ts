import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractNatsConfigs, NatsConfigSource } from '../src/feed/pumpfun-page.ts';

// The shape found on pump.fun's home page on 2026-09-27: the provider props
// escaped inside a flight-data string. The credentials here are made up.
const HTML =
  'self.__next_f.push([1,"...{\\"configs\\":{\\"ADVANCED\\":{\\"timeout\\":5000,\\"reconnectTimeWait\\":1000,' +
  '\\"maxReconnectAttempts\\":-1,\\"pingInterval\\":5000,\\"maxPingOut\\":2,\\"servers\\":\\"wss://prod-advanced.nats.realtime.pump.fun\\",' +
  '\\"user\\":\\"fake-user\\",\\"pass\\":\\"fake-pass-1\\"},\\"UNIFIED\\":{\\"timeout\\":5000,\\"waitOnFirstConnect\\":true,' +
  '\\"servers\\":\\"wss://unified-prod.nats.realtime.pump.fun\\",\\"user\\":\\"fake-user\\",\\"pass\\":\\"fake-pass-2\\"},' +
  '\\"MULTICHAIN\\":{\\"timeout\\":5000,\\"servers\\":[\\"wss://multichain-prod.nats.realtime.pump.fun\\"],\\"user\\":\\"fake-user\\",\\"pass\\":\\"fake-pass-3\\"}}}"])';

test('the NATS settings are read out of the escaped props on the page', () => {
  const c = extractNatsConfigs(HTML);
  assert.deepEqual(c.UNIFIED, { servers: 'wss://unified-prod.nats.realtime.pump.fun', user: 'fake-user', pass: 'fake-pass-2' });
  assert.equal(c.ADVANCED?.pass, 'fake-pass-1');
  assert.equal(c.MULTICHAIN?.servers, 'wss://multichain-prod.nats.realtime.pump.fun', 'a list of servers works too');
  assert.equal(c.CORE, undefined);
});

test('plain, unescaped JSON works the same', () => {
  const c = extractNatsConfigs('{"UNIFIED":{"servers":"wss://a.example","user":"u","pass":"p"}}');
  assert.deepEqual(c.UNIFIED, { servers: 'wss://a.example', user: 'u', pass: 'p' });
});

test('a page without the settings is an error, not an empty success', async () => {
  const src = new NatsConfigSource(async () => new Response('<html>maintenance</html>', { status: 200 }));
  await assert.rejects(() => src.get('UNIFIED'), /no longer carries/);
});

test('the page is fetched once and reused until forced', async () => {
  let calls = 0;
  const src = new NatsConfigSource(async () => {
    calls++;
    return new Response(HTML, { status: 200 });
  });
  await src.get('UNIFIED');
  await src.get('MULTICHAIN');
  assert.equal(calls, 1);
  await src.get('UNIFIED', true);
  assert.equal(calls, 2);
});
