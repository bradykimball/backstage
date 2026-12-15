/*
 * Copyright 2026 The Backstage Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  mockServices,
  TestDatabaseId,
  TestDatabases,
} from '@backstage/backend-test-utils';
import { ActionsUsageRecord } from '@internal/plugin-github-actions-budget-node';
import { BudgetStore } from './BudgetStore';

jest.setTimeout(60_000);

const databases = TestDatabases.create({
  ids: ['POSTGRES_14', 'SQLITE_3'],
});

const record = (
  overrides: Partial<ActionsUsageRecord> = {},
): ActionsUsageRecord => ({
  date: '2026-12-01',
  organization: 'acme',
  repository: 'acme/web',
  sku: 'actions_linux',
  unitType: 'Minutes',
  quantity: 100,
  grossAmount: 0.6,
  netAmount: 0.6,
  ...overrides,
});

describe.each(databases.eachSupportedId())('BudgetStore (%s)', databaseId => {
  async function createStore(id: TestDatabaseId) {
    const knex = await databases.init(id);
    return BudgetStore.create({ database: mockServices.database({ knex }) });
  }

  it('sets, changes and deletes a budget, keeping a change log', async () => {
    const store = await createStore(databaseId);
    const entityRef = 'group:default/team-a';

    await store.setBudget({
      entityRef,
      input: { monthlyBudget: 500, alertThresholds: [50, 100] },
      changedBy: 'user:default/alice',
      currentPeriod: '2026-12',
      now: new Date('2026-12-01T00:00:00Z'),
    });
    const updated = await store.setBudget({
      entityRef,
      input: {
        monthlyBudget: 750.5,
        alertThresholds: [80],
        chargebackCode: 'PRJ-1234',
        notes: 'Release month',
      },
      changedBy: 'user:default/bob',
      currentPeriod: '2026-12',
      now: new Date('2026-12-02T00:00:00Z'),
    });

    expect(updated).toEqual({
      entityRef,
      monthlyBudget: 750.5,
      alertThresholds: [80],
      chargebackCode: 'PRJ-1234',
      notes: 'Release month',
      createdBy: 'user:default/alice',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedBy: 'user:default/bob',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    await expect(store.listBudgets()).resolves.toHaveLength(1);

    await expect(
      store.deleteBudget({ entityRef, changedBy: 'user:default/bob' }),
    ).resolves.toBe(true);
    await expect(
      store.deleteBudget({ entityRef, changedBy: 'user:default/bob' }),
    ).resolves.toBe(false);
    await expect(store.getBudget(entityRef)).resolves.toBeUndefined();

    const changes = await store.listChanges(entityRef);
    expect(changes.map(c => [c.action, c.monthlyBudget, c.changedBy])).toEqual([
      ['delete', undefined, 'user:default/bob'],
      ['set', 750.5, 'user:default/bob'],
      ['set', 500, 'user:default/alice'],
    ]);
  });

  it('replaces the usage of a period and aggregates it', async () => {
    const store = await createStore(databaseId);

    await store.replacePeriodUsage({
      period: '2026-12',
      source: 'test',
      records: [record({ netAmount: 999 })],
    });
    await store.replacePeriodUsage({
      period: '2026-12',
      source: 'test',
      records: [
        record(),
        // Same day, repo and SKU: merged into the line above
        record({ quantity: 50, grossAmount: 0.3, netAmount: 0.3 }),
        record({ date: '2026-12-02', sku: 'actions_macos', netAmount: 6.2 }),
        record({ repository: 'ACME/API', netAmount: 2 }),
        record({ repository: 'acme/someone-else', netAmount: 1000 }),
        record({ repository: undefined, sku: 'actions_storage', netAmount: 5 }),
      ],
    });
    await store.replacePeriodUsage({
      period: '2026-11',
      source: 'test',
      records: [record({ date: '2026-11-30', netAmount: 4 })],
    });

    const totals = await store.getPeriodTotals({
      repositories: ['acme/web', 'acme/api'],
      periods: ['2026-11', '2026-12'],
    });
    expect(totals.get('2026-11')?.netAmount).toBeCloseTo(4);
    expect(totals.get('2026-12')?.netAmount).toBeCloseTo(0.9 + 6.2 + 2);
    expect(totals.get('2026-12')?.quantity).toBe(350);

    const byRepository = await store.getBreakdown({
      repositories: ['acme/web', 'acme/api'],
      period: '2026-12',
      by: 'repository',
    });
    expect(
      byRepository.map(i => [i.key, Number(i.netAmount.toFixed(2))]),
    ).toEqual([
      ['acme/web', 7.1],
      ['acme/api', 2],
    ]);

    const bySku = await store.getBreakdown({
      repositories: ['acme/web'],
      period: '2026-12',
      by: 'sku',
    });
    expect(bySku.map(i => i.key)).toEqual(['actions_macos', 'actions_linux']);

    await expect(store.listIngestedPeriods()).resolves.toEqual(
      new Set(['2026-11', '2026-12']),
    );
    await expect(store.getLastIngestedAt()).resolves.toEqual(
      expect.any(String),
    );
  });

  it('returns no totals for an entity without repositories', async () => {
    const store = await createStore(databaseId);
    const totals = await store.getPeriodTotals({
      repositories: [],
      periods: ['2026-12'],
    });
    expect(totals.size).toBe(0);
  });

  it('records sent alert thresholds and re-arms them when the budget changes', async () => {
    const store = await createStore(databaseId);
    const entityRef = 'group:default/team-a';
    await store.setBudget({
      entityRef,
      input: { monthlyBudget: 100, alertThresholds: [50, 100] },
      changedBy: 'user:default/alice',
      currentPeriod: '2026-12',
    });

    await store.markThresholdsSent({
      entityRef,
      period: '2026-12',
      thresholds: [50],
    });
    // Marking twice is harmless
    await store.markThresholdsSent({
      entityRef,
      period: '2026-12',
      thresholds: [50],
    });
    await expect(
      store.listSentThresholds(entityRef, '2026-12'),
    ).resolves.toEqual(new Set([50]));

    await store.setBudget({
      entityRef,
      input: { monthlyBudget: 200, alertThresholds: [50, 100] },
      changedBy: 'user:default/alice',
      currentPeriod: '2026-12',
    });
    await expect(
      store.listSentThresholds(entityRef, '2026-12'),
    ).resolves.toEqual(new Set());
  });
});
