import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from './index.js';

test('data-table parses CSV and computes group-by aggregations', async () => {
  const csv = 'category,cost\napi,12.5\napi,7.5\nstorage,5\n';
  const exec = plugin.tools[0].execute;
  const summary = await exec.summarizeTableAsync({ text: csv, format: 'csv' });
  assert.deepEqual(summary.headers, ['category', 'cost']);
  assert.equal(summary.rowCount, 3);

  const agg = await exec.groupByAggregateAsync({ text: csv, format: 'csv', groupBy: 'category', metricColumn: 'cost' });
  assert.equal(agg.groups[0].group, 'api');
  assert.equal(agg.groups[0].count, 2);
  assert.equal(agg.groups[0].sum, 20);
  assert.equal(agg.groups[0].avg, 10);
});
