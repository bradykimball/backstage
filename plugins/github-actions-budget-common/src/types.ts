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

import { BillingPeriod } from './periods';

/**
 * The GitHub Actions budget for one catalog entity, in the configured
 * currency (USD by default). A budget applies to every billing period from the
 * time it is set until it is changed or removed.
 *
 * @public
 */
export interface ActionsBudget {
  /** The budgeted entity: a team Group, or a single Component. */
  entityRef: string;
  /** Monthly limit, in whole or fractional currency units. */
  monthlyBudget: number;
  /** Percentages of the budget at which owners are notified, e.g. [50, 80, 100]. */
  alertThresholds: number[];
  /**
   * The project, cost-center or GL code that this entity's Actions spend is
   * charged back to.
   */
  chargebackCode?: string;
  /** Free-form notes, such as why the budget was set at this level. */
  notes?: string;
  /** Entity ref of the user who created the budget. */
  createdBy: string;
  createdAt: string;
  /** Entity ref of the user who last changed the budget. */
  updatedBy: string;
  updatedAt: string;
}

/**
 * The fields a user sets when creating or changing a budget.
 *
 * @public
 */
export interface ActionsBudgetInput {
  monthlyBudget: number;
  alertThresholds?: number[];
  chargebackCode?: string;
  notes?: string;
}

/**
 * One entry of the audit log of budget changes.
 *
 * @public
 */
export interface ActionsBudgetChange {
  id: number;
  entityRef: string;
  action: 'set' | 'delete';
  changedBy: string;
  changedAt: string;
  monthlyBudget?: number;
  chargebackCode?: string;
  alertThresholds?: number[];
  notes?: string;
}

/**
 * Where the entity stands against its budget in a billing period.
 *
 * - `no-budget`: no budget is set
 * - `ok`: below the first alert threshold
 * - `warning`: at or above an alert threshold, but under budget
 * - `over`: at or above 100% of the budget
 *
 * @public
 */
export type BudgetStatus = 'no-budget' | 'ok' | 'warning' | 'over';

/**
 * Actions spend for one billing period.
 *
 * @public
 */
export interface MonthlyActionsUsage {
  period: BillingPeriod;
  /** Billed amount, after GitHub's included minutes and other discounts. */
  netAmount: number;
  /** List-price amount, before discounts. */
  grossAmount: number;
  /** Total quantity, mostly minutes. */
  quantity: number;
  /** The budget that was in effect at the end of the period, if any. */
  budget?: number;
}

/**
 * Spend broken down by one dimension, such as repository or SKU.
 *
 * @public
 */
export interface ActionsUsageBreakdownItem {
  key: string;
  netAmount: number;
  grossAmount: number;
  quantity: number;
  unitType?: string;
}

/**
 * Everything the entity page needs: the budget, the current period, monthly
 * history and the current period broken down by repository and SKU.
 *
 * @public
 */
export interface EntityActionsUsageSummary {
  entityRef: string;
  currency: string;
  /** `owner/repo` slugs whose usage is counted for this entity. */
  repositories: string[];
  budget?: ActionsBudget;
  current: {
    period: BillingPeriod;
    netAmount: number;
    grossAmount: number;
    quantity: number;
    /** Straight-line projection of the period's spend from the days so far. */
    forecastAmount: number;
    daysElapsed: number;
    daysInPeriod: number;
    /** Spend as a percentage of the budget, when a budget is set. */
    percentUsed?: number;
    status: BudgetStatus;
  };
  /** One entry per period, oldest first, including periods with no usage. */
  history: MonthlyActionsUsage[];
  /** Current period by repository, largest spend first. */
  byRepository: ActionsUsageBreakdownItem[];
  /** Current period by SKU (runner type, storage, ...), largest spend first. */
  bySku: ActionsUsageBreakdownItem[];
  /** The name of the usage source, e.g. `github` or `http`. */
  source: string;
  /** When usage was last ingested from the source, if ever. */
  lastIngestedAt?: string;
  /** Whether the requesting user may change this entity's budget. */
  canEdit: boolean;
}

/**
 * One line of the chargeback report: an entity's spend in a period and the
 * code it is charged back to.
 *
 * @public
 */
export interface ChargebackReportRow {
  entityRef: string;
  chargebackCode?: string;
  monthlyBudget: number;
  netAmount: number;
  grossAmount: number;
  /** Spend above the budget, or 0. */
  overage: number;
  percentUsed: number;
  status: BudgetStatus;
  repositories: string[];
}

/**
 * The chargeback report for one billing period.
 *
 * @public
 */
export interface ChargebackReport {
  period: BillingPeriod;
  currency: string;
  rows: ChargebackReportRow[];
  totals: {
    monthlyBudget: number;
    netAmount: number;
    overage: number;
  };
  lastIngestedAt?: string;
}
