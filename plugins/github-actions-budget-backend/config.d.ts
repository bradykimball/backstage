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

import { SchedulerServiceTaskScheduleDefinitionConfig } from '@backstage/backend-plugin-api';

export interface Config {
  /** Configuration for the GitHub Actions budget plugin */
  githubActionsBudget?: {
    /**
     * Where Actions usage comes from.
     *
     * - `github`: GitHub's enhanced billing usage API, per organization
     * - `http`: an internal usage platform that serves the documented JSON contract
     * - `mock`: generated demo data, for local development only
     *
     * A backend module that sets a provider through
     * `actionsBudgetUsageProviderExtensionPoint` takes precedence.
     *
     * Defaults to `github`.
     */
    usageSource?: 'github' | 'http' | 'mock';

    /** Settings for the `github` usage source. */
    github?: {
      /**
       * The GitHub host, matching an entry in `integrations.github`.
       * Defaults to `github.com`.
       */
      host?: string;
      /**
       * The organizations to read usage for. The integration's credentials
       * must belong to an organization owner or billing manager, or to a
       * GitHub App with read access to organization administration.
       */
      organizations: string[];
    };

    /** Settings for the `http` usage source. */
    http?: {
      /**
       * The URL of the usage endpoint. The plugin calls it as
       * `GET <url>?period=YYYY-MM` and expects `{ "items": ActionsUsageRecord[] }`.
       */
      url: string;
      /**
       * A token sent as `Authorization: Bearer <token>`.
       * @visibility secret
       */
      token?: string;
    };

    /** How often, and how far back, usage is ingested. */
    ingestion?: {
      /**
       * The ingestion schedule. Defaults to every 6 hours. The current and
       * previous period are fetched each run, since GitHub revises recent
       * usage.
       */
      schedule?: SchedulerServiceTaskScheduleDefinitionConfig;
      /**
       * How many past periods to fetch once, when they have never been
       * ingested. GitHub keeps 24 months. Defaults to 12.
       */
      backfillMonths?: number;
    };

    /**
     * When true (the default), only owners of an entity may change its
     * budget: members of the Group itself, or of the Group that owns the
     * Component. The `github-actions-budget.budget.update` permission is
     * checked as well, either way.
     */
    requireOwnership?: boolean;

    /**
     * Entity refs of groups whose members may change any budget, such as a
     * platform or FinOps team. For example `group:default/finops`.
     */
    adminGroups?: string[];

    /**
     * An entity annotation that holds a default chargeback code, used when a
     * budget is first set without one. For example `example.com/cost-center`.
     */
    chargebackCodeAnnotation?: string;

    /** The currency that amounts are reported in. Defaults to `USD`. */
    currency?: string;

    /**
     * Default alert thresholds, as percentages of the budget, for budgets
     * set without their own. Defaults to [50, 80, 100].
     */
    defaultAlertThresholds?: number[];

    /**
     * When true (the default), owners are notified through Backstage
     * notifications as spend crosses an alert threshold. Requires the
     * notifications backend.
     */
    notifications?: boolean;
  };
}
