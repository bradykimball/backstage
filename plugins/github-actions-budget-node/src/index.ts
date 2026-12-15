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

/**
 * Node.js library for the GitHub Actions budget plugin.
 *
 * Use it to write a backend module that feeds usage from your own platform
 * into the plugin, instead of the built-in `github` and `http` sources.
 *
 * @packageDocumentation
 */

import { createExtensionPoint } from '@backstage/backend-plugin-api';
import { BillingPeriod } from '@internal/plugin-github-actions-budget-common';

/**
 * One line of GitHub Actions usage: what one repository consumed of one SKU
 * on one day. This mirrors the line items of GitHub's enhanced billing usage
 * report.
 *
 * @public
 */
export interface ActionsUsageRecord {
  /** The UTC day of the usage, `YYYY-MM-DD`. */
  date: string;
  /** The GitHub organization login. */
  organization: string;
  /**
   * The repository, as `owner/repo`. Usage that GitHub does not attribute to
   * a repository (such as some storage) has none, and counts toward no
   * entity.
   */
  repository?: string;
  /** The SKU, such as `actions_linux` or `actions_storage`. */
  sku: string;
  /** The unit of `quantity`, such as `Minutes` or `GigabyteHours`. */
  unitType: string;
  quantity: number;
  /** List-price amount, before discounts. */
  grossAmount: number;
  /** Billed amount, after included minutes and other discounts. */
  netAmount: number;
}

/**
 * A source of GitHub Actions usage.
 *
 * @public
 */
export interface ActionsUsageProvider {
  /** A short name for the source, shown in the UI, e.g. `github`. */
  readonly name: string;
  /**
   * Returns every Actions usage record of the billing period. The plugin
   * replaces what it stored for the period with the result, so a provider
   * must return the whole period each time, not just new records.
   */
  getUsage(options: {
    period: BillingPeriod;
    signal?: AbortSignal;
  }): Promise<ActionsUsageRecord[]>;
}

/**
 * The extension point for replacing the source of GitHub Actions usage.
 *
 * @public
 */
export interface ActionsBudgetUsageProviderExtensionPoint {
  setUsageProvider(provider: ActionsUsageProvider): void;
}

/**
 * The extension point for replacing the source of GitHub Actions usage. A
 * provider set here takes precedence over `githubActionsBudget.usageSource`.
 *
 * @example
 * ```ts
 * export default createBackendModule({
 *   pluginId: 'github-actions-budget',
 *   moduleId: 'usage-platform',
 *   register(reg) {
 *     reg.registerInit({
 *       deps: { usage: actionsBudgetUsageProviderExtensionPoint },
 *       async init({ usage }) {
 *         usage.setUsageProvider(new MyUsagePlatformProvider());
 *       },
 *     });
 *   },
 * });
 * ```
 *
 * @public
 */
export const actionsBudgetUsageProviderExtensionPoint =
  createExtensionPoint<ActionsBudgetUsageProviderExtensionPoint>({
    id: 'github-actions-budget.usage-provider',
  });
