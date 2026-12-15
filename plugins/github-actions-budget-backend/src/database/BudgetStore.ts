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
  DatabaseService,
  resolvePackagePath,
} from '@backstage/backend-plugin-api';
import {
  ActionsBudget,
  ActionsBudgetChange,
  ActionsBudgetInput,
  ActionsUsageBreakdownItem,
  BillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import { ActionsUsageRecord } from '@internal/plugin-github-actions-budget-node';
import { Knex } from 'knex';

const migrationsDir = resolvePackagePath(import.meta.url, 'migrations');

/** Keeps `whereIn` lists well under the bind-variable limits of every engine. */
const IN_CHUNK_SIZE = 500;
const INSERT_CHUNK_SIZE = 200;

type BudgetRow = {
  entity_ref: string;
  monthly_budget: number | string;
  alert_thresholds: string;
  chargeback_code: string | null;
  notes: string | null;
  created_by: string;
  created_at: Date | string;
  updated_by: string;
  updated_at: Date | string;
};

type ChangeRow = {
  id: number | string;
  entity_ref: string;
  action: 'set' | 'delete';
  changed_by: string;
  changed_at: Date | string;
  monthly_budget: number | string | null;
  alert_thresholds: string | null;
  chargeback_code: string | null;
  notes: string | null;
};

type AggregateRow = {
  net: number | string | null;
  gross: number | string | null;
  qty: number | string | null;
};

/** Usage totals for one billing period. */
export type PeriodTotals = {
  period: BillingPeriod;
  netAmount: number;
  grossAmount: number;
  quantity: number;
};

function toIso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function rowToBudget(row: BudgetRow): ActionsBudget {
  return {
    entityRef: row.entity_ref,
    monthlyBudget: Number(row.monthly_budget),
    alertThresholds: JSON.parse(row.alert_thresholds),
    chargebackCode: row.chargeback_code ?? undefined,
    notes: row.notes ?? undefined,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedBy: row.updated_by,
    updatedAt: toIso(row.updated_at),
  };
}

function rowToChange(row: ChangeRow): ActionsBudgetChange {
  return {
    id: Number(row.id),
    entityRef: row.entity_ref,
    action: row.action,
    changedBy: row.changed_by,
    changedAt: toIso(row.changed_at),
    monthlyBudget:
      row.monthly_budget === null ? undefined : Number(row.monthly_budget),
    alertThresholds: row.alert_thresholds
      ? JSON.parse(row.alert_thresholds)
      : undefined,
    chargebackCode: row.chargeback_code ?? undefined,
    notes: row.notes ?? undefined,
  };
}

/**
 * Stores budgets, their change log, ingested usage and sent alerts.
 */
export class BudgetStore {
  static async create(options: {
    database: DatabaseService;
  }): Promise<BudgetStore> {
    const client = await options.database.getClient();
    if (!options.database.migrations?.skip) {
      await client.migrate.latest({ directory: migrationsDir });
    }
    return new BudgetStore(client);
  }

  private constructor(private readonly db: Knex) {}

  // Budgets

  async getBudget(entityRef: string): Promise<ActionsBudget | undefined> {
    const row = await this.db<BudgetRow>('budgets')
      .where({ entity_ref: entityRef })
      .first();
    return row ? rowToBudget(row) : undefined;
  }

  async listBudgets(): Promise<ActionsBudget[]> {
    const rows = await this.db<BudgetRow>('budgets').orderBy('entity_ref');
    return rows.map(rowToBudget);
  }

  /**
   * Creates or replaces the budget of an entity, and records the change. A
   * changed budget re-arms its alerts for the current period, so that owners
   * hear about crossing the new thresholds.
   */
  async setBudget(options: {
    entityRef: string;
    input: Required<Pick<ActionsBudgetInput, 'alertThresholds'>> &
      ActionsBudgetInput;
    changedBy: string;
    currentPeriod: BillingPeriod;
    now?: Date;
  }): Promise<ActionsBudget> {
    const { entityRef, input, changedBy, currentPeriod } = options;
    const now = options.now ?? new Date();
    const thresholds = JSON.stringify(input.alertThresholds);

    await this.db.transaction(async tx => {
      const existing = await tx<BudgetRow>('budgets')
        .where({ entity_ref: entityRef })
        .first();
      const values = {
        monthly_budget: input.monthlyBudget,
        alert_thresholds: thresholds,
        chargeback_code: input.chargebackCode ?? null,
        notes: input.notes ?? null,
        updated_by: changedBy,
        updated_at: now,
      };
      if (existing) {
        await tx('budgets').where({ entity_ref: entityRef }).update(values);
      } else {
        await tx('budgets').insert({
          entity_ref: entityRef,
          created_by: changedBy,
          created_at: now,
          ...values,
        });
      }
      await tx('budget_changes').insert({
        entity_ref: entityRef,
        action: 'set',
        changed_by: changedBy,
        changed_at: now,
        monthly_budget: input.monthlyBudget,
        alert_thresholds: thresholds,
        chargeback_code: input.chargebackCode ?? null,
        notes: input.notes ?? null,
      });
      await tx('alerts_sent')
        .where({ entity_ref: entityRef, period: currentPeriod })
        .delete();
    });

    return (await this.getBudget(entityRef))!;
  }

  /** Removes a budget. Returns false if the entity had none. */
  async deleteBudget(options: {
    entityRef: string;
    changedBy: string;
    now?: Date;
  }): Promise<boolean> {
    const now = options.now ?? new Date();
    return this.db.transaction(async tx => {
      const deleted = await tx('budgets')
        .where({ entity_ref: options.entityRef })
        .delete();
      if (!deleted) {
        return false;
      }
      await tx('budget_changes').insert({
        entity_ref: options.entityRef,
        action: 'delete',
        changed_by: options.changedBy,
        changed_at: now,
      });
      await tx('alerts_sent').where({ entity_ref: options.entityRef }).delete();
      return true;
    });
  }

  /** The change log, newest first. Pass no entity for every entity. */
  async listChanges(entityRef?: string): Promise<ActionsBudgetChange[]> {
    const query = this.db<ChangeRow>('budget_changes').orderBy([
      { column: 'changed_at', order: 'desc' },
      { column: 'id', order: 'desc' },
    ]);
    if (entityRef) {
      query.where({ entity_ref: entityRef });
    }
    return (await query).map(rowToChange);
  }

  // Usage

  /**
   * Replaces all stored usage of a period with the given records, in one
   * transaction, and records when it happened.
   */
  async replacePeriodUsage(options: {
    period: BillingPeriod;
    source: string;
    records: ActionsUsageRecord[];
    now?: Date;
  }): Promise<void> {
    const { period, source, records } = options;
    const now = options.now ?? new Date();

    // Collapse records that share a day, repository and SKU, so that
    // providers may return finer-grained line items.
    const merged = new Map<string, Record<string, unknown>>();
    for (const r of records) {
      const repository = r.repository ? r.repository.toLowerCase() : null;
      const key = [r.date, r.organization, repository, r.sku, r.unitType].join(
        '\u0000',
      );
      const existing = merged.get(key) as
        | { quantity: number; gross_amount: number; net_amount: number }
        | undefined;
      if (existing) {
        existing.quantity += r.quantity;
        existing.gross_amount += r.grossAmount;
        existing.net_amount += r.netAmount;
      } else {
        merged.set(key, {
          period,
          date: r.date,
          organization: r.organization,
          repository,
          sku: r.sku,
          unit_type: r.unitType,
          quantity: r.quantity,
          gross_amount: r.grossAmount,
          net_amount: r.netAmount,
        });
      }
    }
    const rows = [...merged.values()];

    await this.db.transaction(async tx => {
      await tx('usage_records').where({ period }).delete();
      for (const batch of chunk(rows, INSERT_CHUNK_SIZE)) {
        await tx('usage_records').insert(batch);
      }
      await tx('ingestions')
        .insert({
          period,
          source,
          record_count: rows.length,
          ingested_at: now,
        })
        .onConflict('period')
        .merge();
    });
  }

  /** The periods that have been ingested at least once. */
  async listIngestedPeriods(): Promise<Set<BillingPeriod>> {
    const rows = await this.db('ingestions').select('period');
    return new Set(rows.map(r => r.period));
  }

  async getLastIngestedAt(): Promise<string | undefined> {
    const row = await this.db('ingestions')
      .max({ last: 'ingested_at' })
      .first();
    return row?.last ? toIso(row.last) : undefined;
  }

  /** Usage totals per period for a set of repositories. */
  async getPeriodTotals(options: {
    repositories: string[];
    periods: BillingPeriod[];
  }): Promise<Map<BillingPeriod, PeriodTotals>> {
    const totals = new Map<BillingPeriod, PeriodTotals>();
    const repositories = options.repositories.map(r => r.toLowerCase());
    for (const repos of chunk(repositories, IN_CHUNK_SIZE)) {
      const rows: Array<AggregateRow & { period: string }> = await this.db(
        'usage_records',
      )
        .whereIn('period', options.periods)
        .whereIn('repository', repos)
        .groupBy('period')
        .select('period')
        .sum({ net: 'net_amount', gross: 'gross_amount', qty: 'quantity' });
      for (const row of rows) {
        const current = totals.get(row.period) ?? {
          period: row.period,
          netAmount: 0,
          grossAmount: 0,
          quantity: 0,
        };
        current.netAmount += Number(row.net ?? 0);
        current.grossAmount += Number(row.gross ?? 0);
        current.quantity += Number(row.qty ?? 0);
        totals.set(row.period, current);
      }
    }
    return totals;
  }

  /** A period's usage for a set of repositories, broken down by one column. */
  async getBreakdown(options: {
    repositories: string[];
    period: BillingPeriod;
    by: 'repository' | 'sku';
  }): Promise<ActionsUsageBreakdownItem[]> {
    const items = new Map<string, ActionsUsageBreakdownItem>();
    const repositories = options.repositories.map(r => r.toLowerCase());
    for (const repos of chunk(repositories, IN_CHUNK_SIZE)) {
      const rows: Array<AggregateRow & { key: string; unit_type: string }> =
        await this.db('usage_records')
          .where('period', options.period)
          .whereIn('repository', repos)
          .groupBy(options.by, 'unit_type')
          .select({ key: options.by, unit_type: 'unit_type' })
          .sum({ net: 'net_amount', gross: 'gross_amount', qty: 'quantity' });
      for (const row of rows) {
        const current = items.get(row.key) ?? {
          key: row.key,
          netAmount: 0,
          grossAmount: 0,
          quantity: 0,
          unitType: row.unit_type,
        };
        current.netAmount += Number(row.net ?? 0);
        current.grossAmount += Number(row.gross ?? 0);
        current.quantity += Number(row.qty ?? 0);
        if (current.unitType !== row.unit_type) {
          // Mixed units, such as minutes and storage, can't be summed meaningfully
          current.unitType = undefined;
        }
        items.set(row.key, current);
      }
    }
    return [...items.values()].sort((a, b) => b.netAmount - a.netAmount);
  }

  // Alerts

  async listSentThresholds(
    entityRef: string,
    period: BillingPeriod,
  ): Promise<Set<number>> {
    const rows = await this.db('alerts_sent')
      .where({ entity_ref: entityRef, period })
      .select('threshold');
    return new Set(rows.map(r => Number(r.threshold)));
  }

  async markThresholdsSent(options: {
    entityRef: string;
    period: BillingPeriod;
    thresholds: number[];
    now?: Date;
  }): Promise<void> {
    if (!options.thresholds.length) {
      return;
    }
    const now = options.now ?? new Date();
    await this.db('alerts_sent')
      .insert(
        options.thresholds.map(threshold => ({
          entity_ref: options.entityRef,
          period: options.period,
          threshold,
          sent_at: now,
        })),
      )
      .onConflict(['entity_ref', 'period', 'threshold'])
      .ignore();
  }
}
