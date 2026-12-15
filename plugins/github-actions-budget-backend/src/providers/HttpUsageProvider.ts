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

import { Config } from '@backstage/config';
import { InputError, ResponseError } from '@backstage/errors';
import { BillingPeriod } from '@internal/plugin-github-actions-budget-common';
import {
  ActionsUsageProvider,
  ActionsUsageRecord,
} from '@internal/plugin-github-actions-budget-node';
import { z } from 'zod/v4';

const recordSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  organization: z.string().min(1),
  repository: z.string().nullish(),
  sku: z.string().min(1),
  unitType: z.string().min(1),
  quantity: z.number(),
  grossAmount: z.number(),
  netAmount: z.number(),
});

const responseSchema = z.object({ items: z.array(recordSchema) });

/**
 * Reads GitHub Actions usage from an internal usage platform.
 *
 * The platform is called as `GET <url>?period=YYYY-MM` and must answer with
 * `{ "items": ActionsUsageRecord[] }`: every Actions line item of that
 * period, by day, repository and SKU.
 */
export class HttpUsageProvider implements ActionsUsageProvider {
  readonly name = 'http';

  static fromConfig(
    config: Config,
    options?: { fetch?: typeof fetch },
  ): HttpUsageProvider {
    return new HttpUsageProvider({
      url: config.getString('githubActionsBudget.http.url'),
      token: config.getOptionalString('githubActionsBudget.http.token'),
      fetch: options?.fetch,
    });
  }

  private readonly fetch: typeof fetch;

  constructor(
    private readonly options: {
      url: string;
      token?: string;
      fetch?: typeof fetch;
    },
  ) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  async getUsage(options: {
    period: BillingPeriod;
    signal?: AbortSignal;
  }): Promise<ActionsUsageRecord[]> {
    const url = new URL(this.options.url);
    url.searchParams.set('period', options.period);
    const response = await this.fetch(url, {
      headers: {
        Accept: 'application/json',
        ...(this.options.token
          ? { Authorization: `Bearer ${this.options.token}` }
          : {}),
      },
      signal: options.signal,
    });
    if (!response.ok) {
      throw await ResponseError.fromResponse(response);
    }
    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new InputError(
        `Usage platform response did not match the expected contract: ${parsed.error.message}`,
      );
    }
    return parsed.data.items
      .filter(item => item.date.startsWith(options.period))
      .map(item => ({
        ...item,
        date: item.date.slice(0, 10),
        repository: item.repository ? item.repository.toLowerCase() : undefined,
      }));
  }
}
