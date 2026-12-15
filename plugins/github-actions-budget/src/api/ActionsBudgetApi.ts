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

import { CompoundEntityRef } from '@backstage/catalog-model';
import { ResponseError } from '@backstage/errors';
import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import {
  ActionsBudget,
  ActionsBudgetChange,
  ActionsBudgetInput,
  BillingPeriod,
  ChargebackReport,
  EntityActionsUsageSummary,
} from '@internal/plugin-github-actions-budget-common';

/**
 * Client for the GitHub Actions budget backend.
 *
 * @public
 */
export interface ActionsBudgetApi {
  getEntitySummary(
    entity: CompoundEntityRef,
    options?: { months?: number },
  ): Promise<EntityActionsUsageSummary>;
  setBudget(
    entity: CompoundEntityRef,
    input: ActionsBudgetInput,
  ): Promise<ActionsBudget>;
  deleteBudget(entity: CompoundEntityRef): Promise<void>;
  getBudgetChanges(entity: CompoundEntityRef): Promise<ActionsBudgetChange[]>;
  getChargebackReport(period: BillingPeriod): Promise<ChargebackReport>;
  /** Downloads the chargeback report of a period as a CSV file. */
  downloadChargebackCsv(period: BillingPeriod): Promise<Blob>;
}

/**
 * The API reference for {@link ActionsBudgetApi}.
 *
 * @public
 */
export const actionsBudgetApiRef = createApiRef<ActionsBudgetApi>({
  id: 'plugin.github-actions-budget.service',
});

/**
 * The default {@link ActionsBudgetApi} implementation.
 *
 * @public
 */
export class ActionsBudgetClient implements ActionsBudgetApi {
  constructor(
    private readonly options: {
      discoveryApi: DiscoveryApi;
      fetchApi: FetchApi;
    },
  ) {}

  async getEntitySummary(
    entity: CompoundEntityRef,
    options?: { months?: number },
  ): Promise<EntityActionsUsageSummary> {
    const query = options?.months ? `?months=${options.months}` : '';
    return this.json(`${this.entityPath(entity)}/summary${query}`);
  }

  async setBudget(
    entity: CompoundEntityRef,
    input: ActionsBudgetInput,
  ): Promise<ActionsBudget> {
    return this.json(`${this.entityPath(entity)}/budget`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  }

  async deleteBudget(entity: CompoundEntityRef): Promise<void> {
    await this.request(`${this.entityPath(entity)}/budget`, {
      method: 'DELETE',
    });
  }

  async getBudgetChanges(
    entity: CompoundEntityRef,
  ): Promise<ActionsBudgetChange[]> {
    const body = await this.json<{ items: ActionsBudgetChange[] }>(
      `${this.entityPath(entity)}/budget/changes`,
    );
    return body.items;
  }

  async getChargebackReport(period: BillingPeriod): Promise<ChargebackReport> {
    return this.json(`/chargeback?period=${encodeURIComponent(period)}`);
  }

  async downloadChargebackCsv(period: BillingPeriod): Promise<Blob> {
    const response = await this.request(
      `/chargeback?period=${encodeURIComponent(period)}&format=csv`,
    );
    return response.blob();
  }

  private entityPath(entity: CompoundEntityRef): string {
    return `/entity/${[entity.namespace, entity.kind, entity.name]
      .map(part => encodeURIComponent(part.toLocaleLowerCase('en-US')))
      .join('/')}`;
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const baseUrl = await this.options.discoveryApi.getBaseUrl(
      'github-actions-budget',
    );
    const response = await this.options.fetchApi.fetch(
      `${baseUrl}${path}`,
      init,
    );
    if (!response.ok) {
      throw await ResponseError.fromResponse(response);
    }
    return response;
  }

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    return (await this.request(path, init)).json();
  }
}
