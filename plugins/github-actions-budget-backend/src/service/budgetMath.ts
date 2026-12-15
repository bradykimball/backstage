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
  ActionsBudgetChange,
  BillingPeriod,
  BudgetStatus,
  daysInBillingPeriod,
  parseBillingPeriod,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';

/** The share of the budget at which an entity is flagged as at risk. */
export const WARNING_RATIO = 0.8;

/** Rounds a currency amount to cents. */
export function roundAmount(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Where spend stands against a budget: over once it reaches the budget, and
 * at risk once it reaches 80% of it or is forecast to exceed it.
 */
export function getBudgetStatus(options: {
  netAmount: number;
  budget?: number;
  forecastAmount?: number;
}): BudgetStatus {
  const { netAmount, budget, forecastAmount } = options;
  if (budget === undefined) {
    return 'no-budget';
  }
  if (netAmount >= budget && (budget > 0 || netAmount > 0)) {
    return 'over';
  }
  if (
    netAmount >= budget * WARNING_RATIO ||
    (forecastAmount !== undefined && forecastAmount > budget)
  ) {
    return 'warning';
  }
  return 'ok';
}

/**
 * How far into a period `now` is. A period that has ended counts as complete
 * and a future one as not started.
 */
export function getPeriodProgress(
  period: BillingPeriod,
  now: Date,
): { daysElapsed: number; daysInPeriod: number } {
  const daysInPeriod = daysInBillingPeriod(period);
  const current = toBillingPeriod(now);
  if (period < current) {
    return { daysElapsed: daysInPeriod, daysInPeriod };
  }
  if (period > current) {
    return { daysElapsed: 0, daysInPeriod };
  }
  return { daysElapsed: now.getUTCDate(), daysInPeriod };
}

/** A straight-line projection of a period's spend from the days so far. */
export function forecastSpend(options: {
  netAmount: number;
  daysElapsed: number;
  daysInPeriod: number;
}): number {
  const { netAmount, daysElapsed, daysInPeriod } = options;
  if (daysElapsed <= 0) {
    return 0;
  }
  return roundAmount((netAmount / daysElapsed) * daysInPeriod);
}

/** The first instant after a billing period, in UTC. */
export function endOfBillingPeriod(period: BillingPeriod): Date {
  const { year, month } = parseBillingPeriod(period);
  return new Date(Date.UTC(year, month, 1));
}

/** The budget that applied at the end of a billing period. */
export type BudgetInEffect = {
  monthlyBudget: number;
  chargebackCode?: string;
};

/**
 * Works out from the change log which budget applied to an entity at the end
 * of a billing period, so that past periods are judged and charged back
 * against the budget of their time rather than today's.
 *
 * @param changes - the entity's change log, in any order
 */
export function getBudgetInEffect(
  changes: ActionsBudgetChange[],
  period: BillingPeriod,
): BudgetInEffect | undefined {
  const end = endOfBillingPeriod(period).getTime();
  let latest: ActionsBudgetChange | undefined;
  for (const change of changes) {
    const at = new Date(change.changedAt).getTime();
    if (at >= end) {
      continue;
    }
    if (
      !latest ||
      at > new Date(latest.changedAt).getTime() ||
      (at === new Date(latest.changedAt).getTime() && change.id > latest.id)
    ) {
      latest = change;
    }
  }
  if (
    !latest ||
    latest.action !== 'set' ||
    latest.monthlyBudget === undefined
  ) {
    return undefined;
  }
  return {
    monthlyBudget: latest.monthlyBudget,
    chargebackCode: latest.chargebackCode,
  };
}
