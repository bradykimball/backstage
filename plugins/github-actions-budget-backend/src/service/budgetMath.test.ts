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

import { ActionsBudgetChange } from '@internal/plugin-github-actions-budget-common';
import {
  forecastSpend,
  getBudgetInEffect,
  getBudgetStatus,
  getPeriodProgress,
} from './budgetMath';

describe('getBudgetStatus', () => {
  it('reports no budget', () => {
    expect(getBudgetStatus({ netAmount: 10 })).toBe('no-budget');
  });

  it('is ok well under budget with a forecast under budget', () => {
    expect(
      getBudgetStatus({ netAmount: 10, budget: 100, forecastAmount: 50 }),
    ).toBe('ok');
  });

  it('warns at 80% of the budget', () => {
    expect(getBudgetStatus({ netAmount: 80, budget: 100 })).toBe('warning');
  });

  it('warns when the forecast exceeds the budget', () => {
    expect(
      getBudgetStatus({ netAmount: 20, budget: 100, forecastAmount: 140 }),
    ).toBe('warning');
  });

  it('is over at the budget', () => {
    expect(getBudgetStatus({ netAmount: 100, budget: 100 })).toBe('over');
  });

  it('treats a zero budget as over only once something is spent', () => {
    expect(getBudgetStatus({ netAmount: 0, budget: 0 })).toBe('warning');
    expect(getBudgetStatus({ netAmount: 0.01, budget: 0 })).toBe('over');
  });
});

describe('getPeriodProgress and forecastSpend', () => {
  const now = new Date('2026-12-15T10:00:00Z');

  it('counts days into the current period', () => {
    expect(getPeriodProgress('2026-12', now)).toEqual({
      daysElapsed: 15,
      daysInPeriod: 31,
    });
  });

  it('treats past periods as complete', () => {
    expect(getPeriodProgress('2026-02', now)).toEqual({
      daysElapsed: 28,
      daysInPeriod: 28,
    });
  });

  it('projects spend in a straight line', () => {
    expect(
      forecastSpend({ netAmount: 150, daysElapsed: 15, daysInPeriod: 31 }),
    ).toBe(310);
    expect(
      forecastSpend({ netAmount: 150, daysElapsed: 0, daysInPeriod: 31 }),
    ).toBe(0);
  });
});

describe('getBudgetInEffect', () => {
  const change = (
    id: number,
    changedAt: string,
    action: 'set' | 'delete',
    monthlyBudget?: number,
  ): ActionsBudgetChange => ({
    id,
    entityRef: 'group:default/team-a',
    action,
    changedAt,
    changedBy: 'user:default/alice',
    monthlyBudget,
    chargebackCode: monthlyBudget ? `CC-${monthlyBudget}` : undefined,
  });

  const changes = [
    change(1, '2026-01-10T00:00:00Z', 'set', 100),
    change(2, '2026-03-31T23:59:59Z', 'set', 200),
    change(3, '2026-05-01T00:00:00Z', 'delete'),
    change(4, '2026-07-04T00:00:00Z', 'set', 300),
  ];

  it('is undefined before the first budget', () => {
    expect(getBudgetInEffect(changes, '2025-12')).toBeUndefined();
  });

  it('uses the latest change before the end of the period', () => {
    expect(getBudgetInEffect(changes, '2026-02')).toEqual({
      monthlyBudget: 100,
      chargebackCode: 'CC-100',
    });
    expect(getBudgetInEffect(changes, '2026-03')?.monthlyBudget).toBe(200);
    expect(getBudgetInEffect(changes, '2026-04')?.monthlyBudget).toBe(200);
  });

  it('is undefined while the budget was removed', () => {
    expect(getBudgetInEffect(changes, '2026-05')).toBeUndefined();
    expect(getBudgetInEffect(changes, '2026-06')).toBeUndefined();
  });

  it('does not depend on the order of the log', () => {
    expect(
      getBudgetInEffect([...changes].reverse(), '2026-08')?.monthlyBudget,
    ).toBe(300);
  });
});
