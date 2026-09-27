import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, isValidTimeZone } from '../src/clock.ts';

const SP = 'America/Sao_Paulo';

test('a trade at 23:59 in São Paulo still belongs to that day, although UTC already turned', () => {
  // 2026-09-28 02:59:59 UTC is 23:59:59 on the 27th in São Paulo (UTC-3).
  assert.equal(dayKey(Date.UTC(2026, 8, 28, 2, 59, 59), SP), '2026-09-27');
});

test('the São Paulo day turns at 03:00 UTC', () => {
  assert.equal(dayKey(Date.UTC(2026, 8, 28, 3, 0, 0), SP), '2026-09-28');
});

test('the same instant is a different day in UTC, which is why the zone is a setting', () => {
  const t = Date.UTC(2026, 8, 28, 1, 0, 0);
  assert.equal(dayKey(t, 'UTC'), '2026-09-28');
  assert.equal(dayKey(t, SP), '2026-09-27');
});

test('an unknown time zone is refused instead of silently becoming UTC', () => {
  assert.equal(isValidTimeZone(SP), true);
  assert.equal(isValidTimeZone('Mars/Olympus_Mons'), false);
});
