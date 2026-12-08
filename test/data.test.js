import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanRows, summarise } from '../data.js';

const raw = JSON.parse(readFileSync(new URL('../service-usage.json', import.meta.url)));
const dataset = cleanRows(raw);
const find = (date, service) => dataset.rows.filter((r) => r.date === date && r.service === service);

test('keeps one row per service per day and does not merge the odd Payments-API row', () => {
  assert.equal(find('2026-10-12', 'payments-api').length, 1);
  const [payments] = find('2026-10-19', 'payments-api');
  assert.equal(payments.requests, 95398);
  assert.equal(dataset.rows.length, 239); // 8 services x 30 days, less web-gateway on 10-19
});

test('keeps a row with a bad value but drops just that value', () => {
  const [search] = find('2026-10-09', 'search');
  assert.equal(search.cost_usd, null);
  assert.equal(search.requests, 273809);
  assert.equal(find('2026-10-05', 'media-resize')[0].p95_ms, null);
});

test('reports every problem it handled', () => {
  assert.deepEqual(
    dataset.issues.map((i) => `${i.date} ${i.problem}`).sort(),
    [
      '2026-10-05 Missing p95 latency',
      '2026-10-09 Invalid cost (-130.28)',
      '2026-10-12 Exact duplicate row',
      '2026-10-15 Missing p95 latency',
      '2026-10-19 No data for this day',
      '2026-10-19 Second, different row for the same service and day',
    ],
  );
});

test('flags search, and only search, in the latest week', () => {
  const { alerts } = summarise(dataset);
  assert.deepEqual([...new Set(alerts.map((a) => a.service))], ['search']);
  assert.deepEqual(alerts.map((a) => a.metric).sort(), ['errorRate', 'p95']);
});

test('does not compare when the earlier period is not in the data', () => {
  const result = summarise(dataset, { from: '2026-10-01', to: '2026-10-30' });
  assert.equal(result.previousRange, null);
  assert.deepEqual(result.alerts, []);
});

test('compares the same weekdays, so a Monday is not judged against a Sunday', () => {
  const result = summarise(dataset, { from: '2026-10-12', to: '2026-10-12' });
  assert.deepEqual(result.previousRange, { from: '2026-10-05', to: '2026-10-05' });
  assert.deepEqual(result.alerts, []);
});

test('leaves a service with no data out of both sides of the cost comparison', () => {
  const { costPerDay } = summarise(dataset, { from: '2026-10-19', to: '2026-10-19' }).tiles;
  assert.deepEqual(costPerDay.excluded, ['web-gateway']);
  assert.ok(Math.abs(costPerDay.now / costPerDay.before - 1) < 0.1);
});

test('a missing day does not look like a cost saving', () => {
  const row = (date, service) => ({
    date, service, region: 'r', requests: 100, errors: 1, p95_ms: 10, cost_usd: 50,
  });
  const days = Array.from({ length: 14 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
  const rows = days.flatMap((d) => [row(d, 'a'), row(d, 'b')]);
  const gappy = rows.filter((r) => !(r.service === 'b' && r.date === '2026-01-10'));
  const { costPerDay } = summarise(cleanRows(gappy)).tiles;
  assert.deepEqual(costPerDay, { now: 100, before: 100, excluded: [] });
});
