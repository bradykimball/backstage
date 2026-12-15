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

import { AuthService, LoggerService } from '@backstage/backend-plugin-api';
import {
  Entity,
  parseEntityRef,
  stringifyEntityRef,
} from '@backstage/catalog-model';
import { CatalogService } from '@backstage/plugin-catalog-node';
import { NotificationService } from '@backstage/plugin-notifications-node';
import {
  BillingPeriod,
  ChargebackReport,
  ChargebackReportRow,
  EntityActionsUsageSummary,
  listBillingPeriods,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import { BudgetStore } from '../database/BudgetStore';
import {
  forecastSpend,
  getBudgetInEffect,
  getBudgetStatus,
  getPeriodProgress,
  roundAmount,
} from './budgetMath';
import {
  EntityRepositoryResolver,
  toBudgetKey,
} from './EntityRepositoryResolver';

export type ActionsBudgetServiceOptions = {
  store: BudgetStore;
  resolver: EntityRepositoryResolver;
  catalog: CatalogService;
  auth: AuthService;
  logger: LoggerService;
  notifications?: NotificationService;
  currency: string;
  sourceName: () => string;
  now?: () => Date;
};

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** Budget summaries, chargeback reports and threshold alerts. */
export class ActionsBudgetService {
  constructor(private readonly options: ActionsBudgetServiceOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  currentPeriod(): BillingPeriod {
    return toBillingPeriod(this.now());
  }

  async getEntitySummary(options: {
    entity: Entity;
    months: number;
    canEdit: boolean;
  }): Promise<EntityActionsUsageSummary> {
    const { store, resolver, currency } = this.options;
    const entityRef = toBudgetKey(stringifyEntityRef(options.entity));
    const now = this.now();
    const current = toBillingPeriod(now);
    const periods = listBillingPeriods(current, options.months);

    const [repositories, budget, changes, lastIngestedAt] = await Promise.all([
      resolver.getRepositories(options.entity),
      store.getBudget(entityRef),
      store.listChanges(entityRef),
      store.getLastIngestedAt(),
    ]);
    const [totals, byRepository, bySku] = await Promise.all([
      store.getPeriodTotals({ repositories, periods }),
      store.getBreakdown({ repositories, period: current, by: 'repository' }),
      store.getBreakdown({ repositories, period: current, by: 'sku' }),
    ]);

    const history = periods.map(period => {
      const t = totals.get(period);
      const budgetInEffect =
        period === current
          ? budget?.monthlyBudget
          : getBudgetInEffect(changes, period)?.monthlyBudget;
      return {
        period,
        netAmount: roundAmount(t?.netAmount ?? 0),
        grossAmount: roundAmount(t?.grossAmount ?? 0),
        quantity: t?.quantity ?? 0,
        budget: budgetInEffect,
      };
    });

    const currentTotals = history[history.length - 1];
    const progress = getPeriodProgress(current, now);
    const forecastAmount = forecastSpend({
      netAmount: currentTotals.netAmount,
      ...progress,
    });
    const percentUsed =
      budget && budget.monthlyBudget > 0
        ? roundAmount((currentTotals.netAmount / budget.monthlyBudget) * 100)
        : undefined;

    return {
      entityRef,
      currency,
      repositories,
      budget,
      current: {
        period: current,
        netAmount: currentTotals.netAmount,
        grossAmount: currentTotals.grossAmount,
        quantity: currentTotals.quantity,
        forecastAmount,
        ...progress,
        percentUsed,
        status: getBudgetStatus({
          netAmount: currentTotals.netAmount,
          budget: budget?.monthlyBudget,
          forecastAmount,
        }),
      },
      history,
      byRepository: byRepository.map(i => ({
        ...i,
        netAmount: roundAmount(i.netAmount),
        grossAmount: roundAmount(i.grossAmount),
      })),
      bySku: bySku.map(i => ({
        ...i,
        netAmount: roundAmount(i.netAmount),
        grossAmount: roundAmount(i.grossAmount),
      })),
      source: this.options.sourceName(),
      lastIngestedAt,
      canEdit: options.canEdit,
    };
  }

  /**
   * The chargeback report of a period: every entity that had a budget at the
   * end of the period, with what it spent and the code it is charged to.
   */
  async getChargebackReport(period: BillingPeriod): Promise<ChargebackReport> {
    const { store, resolver, catalog, auth, currency } = this.options;
    const allChanges = await store.listChanges();
    const changesByEntity = new Map<string, typeof allChanges>();
    for (const change of allChanges) {
      const list = changesByEntity.get(change.entityRef) ?? [];
      list.push(change);
      changesByEntity.set(change.entityRef, list);
    }

    const credentials = await auth.getOwnServiceCredentials();
    const rows: ChargebackReportRow[] = [];
    for (const [entityRef, changes] of changesByEntity) {
      const inEffect = getBudgetInEffect(changes, period);
      if (!inEffect) {
        continue;
      }
      const entity = await catalog.getEntityByRef(entityRef, { credentials });
      const repositories = entity ? await resolver.getRepositories(entity) : [];
      const totals = (
        await store.getPeriodTotals({ repositories, periods: [period] })
      ).get(period);
      const netAmount = roundAmount(totals?.netAmount ?? 0);
      const budget = inEffect.monthlyBudget;
      rows.push({
        entityRef,
        chargebackCode: inEffect.chargebackCode,
        monthlyBudget: budget,
        netAmount,
        grossAmount: roundAmount(totals?.grossAmount ?? 0),
        overage: roundAmount(Math.max(0, netAmount - budget)),
        percentUsed: budget > 0 ? roundAmount((netAmount / budget) * 100) : 0,
        status: getBudgetStatus({ netAmount, budget }),
        repositories,
      });
    }
    rows.sort((a, b) => b.netAmount - a.netAmount);

    return {
      period,
      currency,
      rows,
      totals: {
        monthlyBudget: roundAmount(
          rows.reduce((sum, r) => sum + r.monthlyBudget, 0),
        ),
        netAmount: roundAmount(rows.reduce((sum, r) => sum + r.netAmount, 0)),
        overage: roundAmount(rows.reduce((sum, r) => sum + r.overage, 0)),
      },
      lastIngestedAt: await store.getLastIngestedAt(),
    };
  }

  /**
   * Notifies the owners of every budget whose current-period spend has
   * crossed an alert threshold they have not yet been told about.
   */
  async sendThresholdAlerts(): Promise<void> {
    const { store, resolver, catalog, auth, logger, notifications, currency } =
      this.options;
    if (!notifications) {
      return;
    }
    const period = this.currentPeriod();
    const credentials = await auth.getOwnServiceCredentials();

    for (const budget of await store.listBudgets()) {
      if (budget.monthlyBudget <= 0 || !budget.alertThresholds.length) {
        continue;
      }
      try {
        const entity = await catalog.getEntityByRef(budget.entityRef, {
          credentials,
        });
        if (!entity) {
          continue;
        }
        const repositories = await resolver.getRepositories(entity);
        const spent = roundAmount(
          (
            await store.getPeriodTotals({ repositories, periods: [period] })
          ).get(period)?.netAmount ?? 0,
        );
        const percent = (spent / budget.monthlyBudget) * 100;
        const alreadySent = await store.listSentThresholds(
          budget.entityRef,
          period,
        );
        const crossed = budget.alertThresholds
          .filter(t => percent >= t && !alreadySent.has(t))
          .sort((a, b) => a - b);
        if (!crossed.length) {
          continue;
        }

        const threshold = crossed[crossed.length - 1];
        const { kind, namespace, name } = parseEntityRef(budget.entityRef);
        const title =
          entity.metadata.title ?? entity.metadata.name ?? budget.entityRef;
        await notifications.send({
          recipients: { type: 'entity', entityRef: budget.entityRef },
          payload: {
            title: `${title}: GitHub Actions spend reached ${threshold}% of budget`,
            description: [
              `${formatMoney(spent, currency)} of ${formatMoney(
                budget.monthlyBudget,
                currency,
              )} spent in ${period}.`,
              budget.chargebackCode
                ? `Charged back to ${budget.chargebackCode}.`
                : undefined,
            ]
              .filter(Boolean)
              .join(' '),
            link: `/catalog/${namespace}/${kind}/${name}/actions-budget`,
            severity: threshold >= 100 ? 'high' : 'normal',
            topic: 'GitHub Actions budget',
            scope: `github-actions-budget:${budget.entityRef}:${period}`,
          },
        });
        await store.markThresholdsSent({
          entityRef: budget.entityRef,
          period,
          thresholds: crossed,
        });
        logger.info(
          `Notified owners of ${budget.entityRef} that Actions spend reached ${threshold}% of budget`,
        );
      } catch (error) {
        logger.warn(
          `Failed to check or send budget alert for ${budget.entityRef}`,
          error,
        );
      }
    }
  }
}
