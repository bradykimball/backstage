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

import { LoggerService } from '@backstage/backend-plugin-api';
import {
  BillingPeriod,
  listBillingPeriods,
  shiftBillingPeriod,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import { ActionsUsageProvider } from '@internal/plugin-github-actions-budget-node';
import { BudgetStore } from '../database/BudgetStore';

/**
 * Copies usage from the provider into the plugin's database. Each run
 * refreshes the current and previous period, which GitHub still revises, and
 * backfills older periods that were never ingested.
 */
export class UsageIngestor {
  constructor(
    private readonly options: {
      store: BudgetStore;
      provider: ActionsUsageProvider;
      logger: LoggerService;
      backfillMonths: number;
      now?: () => Date;
    },
  ) {}

  /** The periods a run will fetch, oldest first. */
  async getPeriodsToIngest(): Promise<BillingPeriod[]> {
    const { store, backfillMonths } = this.options;
    const current = toBillingPeriod(this.options.now?.() ?? new Date());
    const previous = shiftBillingPeriod(current, -1);
    const ingested = await store.listIngestedPeriods();
    return listBillingPeriods(current, backfillMonths + 1).filter(
      period => period >= previous || !ingested.has(period),
    );
  }

  /** Runs one ingestion. Returns the number of periods that failed. */
  async run(signal?: AbortSignal): Promise<number> {
    const { store, provider, logger } = this.options;
    let failures = 0;
    for (const period of await this.getPeriodsToIngest()) {
      if (signal?.aborted) {
        break;
      }
      try {
        const records = await provider.getUsage({ period, signal });
        await store.replacePeriodUsage({
          period,
          source: provider.name,
          records,
        });
        logger.info(
          `Ingested ${records.length} GitHub Actions usage records for ${period} from ${provider.name}`,
        );
      } catch (error) {
        failures += 1;
        logger.warn(
          `Failed to ingest GitHub Actions usage for ${period} from ${provider.name}`,
          error,
        );
      }
    }
    return failures;
  }
}
