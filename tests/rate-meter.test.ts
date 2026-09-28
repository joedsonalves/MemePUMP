import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateMeter } from '../src/feed/nats.ts';

test('the rate counts the last ten finished seconds', () => {
  const m = new RateMeter(10);
  const t0 = 1_000_000_000_000;
  for (let s = 0; s < 10; s++) for (let k = 0; k < 37; k++) m.add(t0 + s * 1000 + k, 1024);
  const r = m.rate(t0 + 10_000);
  assert.equal(r.msgsPerSec, 37);
  assert.equal(r.kibPerSec, 37);
});

test('the second still running is not counted, so the rate does not dip at every tick', () => {
  const m = new RateMeter(10);
  const t0 = 1_000_000_000_000;
  for (let s = 0; s < 10; s++) m.add(t0 + s * 1000, 100);
  m.add(t0 + 10_000, 100);
  assert.equal(m.rate(t0 + 10_500).msgsPerSec, 1);
});

test('a feed that went silent decays to zero instead of showing its last rate forever', () => {
  const m = new RateMeter(10);
  const t0 = 1_000_000_000_000;
  for (let k = 0; k < 500; k++) m.add(t0 + k, 10);
  assert.equal(m.rate(t0 + 60_000).msgsPerSec, 0);
});
