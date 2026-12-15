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
  BillingPeriod,
  daysInBillingPeriod,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import {
  ActionsUsageProvider,
  ActionsUsageRecord,
} from '@internal/plugin-github-actions-budget-node';

const SKUS = [
  { sku: 'actions_linux', pricePerMinute: 0.006, share: 0.7 },
  { sku: 'actions_windows', pricePerMinute: 0.01, share: 0.2 },
  { sku: 'actions_macos', pricePerMinute: 0.062, share: 0.1 },
];

/** A small, stable hash, so the same repository and day always get the same numbers. */
function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Generates stable, made-up usage for the repositories in the catalog, for
 * local development and demos. Never use it in production: the numbers are
 * not real.
 */
export class MockUsageProvider implements ActionsUsageProvider {
  readonly name = 'mock';

  constructor(
    private readonly options: {
      listRepositories: () => Promise<string[]>;
      now?: () => Date;
    },
  ) {}

  async getUsage(options: {
    period: BillingPeriod;
  }): Promise<ActionsUsageRecord[]> {
    const now = this.options.now?.() ?? new Date();
    const currentPeriod = toBillingPeriod(now);
    if (options.period > currentPeriod) {
      return [];
    }
    const lastDay =
      options.period === currentPeriod
        ? now.getUTCDate()
        : daysInBillingPeriod(options.period);

    const records: ActionsUsageRecord[] = [];
    for (const repository of await this.options.listRepositories()) {
      const [organization] = repository.split('/');
      // Each repository gets its own scale, and grows a little every month
      const scale = 20 + hash(repository) * 400;
      const monthIndex = Number(options.period.slice(5, 7));
      const growth = 1 + (monthIndex % 12) * 0.04;
      for (let day = 1; day <= lastDay; day++) {
        const date = `${options.period}-${String(day).padStart(2, '0')}`;
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
        const weekendFactor = weekday === 0 || weekday === 6 ? 0.2 : 1;
        const minutes =
          scale * growth * weekendFactor * (0.6 + hash(repository + date));
        for (const { sku, pricePerMinute, share } of SKUS) {
          const quantity = Math.round(minutes * share);
          if (quantity === 0) {
            continue;
          }
          const amount = Math.round(quantity * pricePerMinute * 100) / 100;
          records.push({
            date,
            organization,
            repository,
            sku,
            unitType: 'Minutes',
            quantity,
            grossAmount: amount,
            netAmount: amount,
          });
        }
      }
    }
    return records;
  }
}
