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
  AuditorService,
  AuthService,
  BackstageCredentials,
  HttpAuthService,
  PermissionsService,
  UserInfoService,
} from '@backstage/backend-plugin-api';
import { Entity, stringifyEntityRef } from '@backstage/catalog-model';
import { InputError, NotAllowedError, NotFoundError } from '@backstage/errors';
import { CatalogService } from '@backstage/plugin-catalog-node';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import {
  actionsBudgetChargebackReadPermission,
  actionsBudgetUpdatePermission,
  ChargebackReport,
  isBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import express, { Request } from 'express';
import Router from 'express-promise-router';
import { z } from 'zod/v4';
import { BudgetStore } from '../database/BudgetStore';
import { ActionsBudgetService } from './ActionsBudgetService';
import {
  getBudgetOwnerRefs,
  isBudgetableEntity,
  toBudgetKey,
} from './EntityRepositoryResolver';

export type RouterSettings = {
  requireOwnership: boolean;
  adminGroups: string[];
  defaultAlertThresholds: number[];
  chargebackCodeAnnotation?: string;
};

export type RouterOptions = {
  service: ActionsBudgetService;
  store: BudgetStore;
  catalog: CatalogService;
  auth: AuthService;
  httpAuth: HttpAuthService;
  userInfo: UserInfoService;
  permissions: PermissionsService;
  auditor: AuditorService;
  settings: RouterSettings;
};

const MAX_HISTORY_MONTHS = 24;

const budgetInputSchema = z.object({
  monthlyBudget: z.number().min(0).max(100_000_000),
  alertThresholds: z
    .array(z.number().int().min(1).max(1000))
    .max(10)
    .optional(),
  chargebackCode: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(2000).optional(),
});

/**
 * Quotes a CSV field, and neutralizes values that a spreadsheet would run as
 * a formula.
 */
export function toCsvField(value: string | number | undefined): string {
  if (value === undefined) {
    return '';
  }
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function chargebackReportToCsv(report: ChargebackReport): string {
  const header = [
    'period',
    'entity_ref',
    'chargeback_code',
    'currency',
    'monthly_budget',
    'net_amount',
    'gross_amount',
    'overage',
    'percent_used',
    'status',
    'repositories',
  ];
  const lines = report.rows.map(row =>
    [
      report.period,
      row.entityRef,
      row.chargebackCode,
      report.currency,
      row.monthlyBudget.toFixed(2),
      row.netAmount.toFixed(2),
      row.grossAmount.toFixed(2),
      row.overage.toFixed(2),
      row.percentUsed.toFixed(2),
      row.status,
      row.repositories.join(' '),
    ]
      .map(toCsvField)
      .join(','),
  );
  return `${[header.join(','), ...lines].join('\r\n')}\r\n`;
}

export async function createRouter(
  options: RouterOptions,
): Promise<express.Router> {
  const {
    service,
    store,
    catalog,
    auth,
    httpAuth,
    userInfo,
    permissions,
    auditor,
    settings,
  } = options;
  const adminGroups = settings.adminGroups.map(toBudgetKey);

  const router = Router();
  router.use(express.json());

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  async function loadEntity(
    req: Request,
    credentials: BackstageCredentials,
  ): Promise<Entity> {
    const { namespace, kind, name } = req.params;
    const entityRef = stringifyEntityRef({ kind, namespace, name });
    const entity = await catalog.getEntityByRef(entityRef, { credentials });
    if (!entity) {
      throw new NotFoundError(`Entity ${entityRef} not found`);
    }
    if (!isBudgetableEntity(entity)) {
      throw new InputError(
        `Entity ${entityRef} can't have a GitHub Actions budget: it is not a Group and has no github.com/project-slug annotation`,
      );
    }
    return entity;
  }

  /** Why the caller may not change an entity's budget, or undefined if they may. */
  async function whyNotEditable(
    credentials: BackstageCredentials,
    entity: Entity,
  ): Promise<string | undefined> {
    if (!auth.isPrincipal(credentials, 'user')) {
      return 'Only users can change budgets';
    }
    const entityRef = stringifyEntityRef(entity);
    const [decision] = await permissions.authorize(
      [{ permission: actionsBudgetUpdatePermission, resourceRef: entityRef }],
      { credentials },
    );
    if (decision.result !== AuthorizeResult.ALLOW) {
      return `You are not allowed to change the budget of ${entityRef}`;
    }
    if (settings.requireOwnership) {
      const { ownershipEntityRefs } = await userInfo.getUserInfo(credentials);
      const owned = new Set(ownershipEntityRefs.map(toBudgetKey));
      const isAdmin = adminGroups.some(group => owned.has(group));
      const isOwner = getBudgetOwnerRefs(entity).some(ref =>
        owned.has(toBudgetKey(ref)),
      );
      if (!isAdmin && !isOwner) {
        return `Only owners of ${entityRef} can change its budget`;
      }
    }
    return undefined;
  }

  const entityPath = '/entity/:namespace/:kind/:name';

  router.get(`${entityPath}/summary`, async (req, res) => {
    const credentials = await httpAuth.credentials(req);
    const entity = await loadEntity(req, credentials);
    const months = Number(req.query.months ?? 12);
    if (
      !Number.isInteger(months) ||
      months < 1 ||
      months > MAX_HISTORY_MONTHS
    ) {
      throw new InputError(
        `months must be a whole number from 1 to ${MAX_HISTORY_MONTHS}`,
      );
    }
    const canEdit = (await whyNotEditable(credentials, entity)) === undefined;
    res.json(await service.getEntitySummary({ entity, months, canEdit }));
  });

  router.put(`${entityPath}/budget`, async (req, res) => {
    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const entity = await loadEntity(req, credentials);
    const entityRef = toBudgetKey(stringifyEntityRef(entity));

    const parsed = budgetInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new InputError(`Invalid budget: ${parsed.error.message}`);
    }

    const auditorEvent = await auditor.createEvent({
      eventId: 'budget-set',
      severityLevel: 'medium',
      request: req,
      meta: { entityRef, monthlyBudget: parsed.data.monthlyBudget },
    });
    try {
      const reason = await whyNotEditable(credentials, entity);
      if (reason) {
        throw new NotAllowedError(reason);
      }
      const input = parsed.data;
      const chargebackCode =
        input.chargebackCode ||
        (settings.chargebackCodeAnnotation
          ? entity.metadata.annotations?.[settings.chargebackCodeAnnotation]
          : undefined) ||
        undefined;
      const alertThresholds = [
        ...new Set(input.alertThresholds ?? settings.defaultAlertThresholds),
      ].sort((a, b) => a - b);

      const budget = await store.setBudget({
        entityRef,
        input: {
          monthlyBudget: input.monthlyBudget,
          alertThresholds,
          chargebackCode,
          notes: input.notes || undefined,
        },
        changedBy: credentials.principal.userEntityRef,
        currentPeriod: service.currentPeriod(),
      });
      await auditorEvent.success({ meta: { chargebackCode } });
      res.json(budget);
    } catch (error) {
      await auditorEvent.fail({ error: error as Error });
      throw error;
    }
  });

  router.delete(`${entityPath}/budget`, async (req, res) => {
    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const entity = await loadEntity(req, credentials);
    const entityRef = toBudgetKey(stringifyEntityRef(entity));

    const auditorEvent = await auditor.createEvent({
      eventId: 'budget-delete',
      severityLevel: 'medium',
      request: req,
      meta: { entityRef },
    });
    try {
      const reason = await whyNotEditable(credentials, entity);
      if (reason) {
        throw new NotAllowedError(reason);
      }
      const deleted = await store.deleteBudget({
        entityRef,
        changedBy: credentials.principal.userEntityRef,
      });
      if (!deleted) {
        throw new NotFoundError(`${entityRef} has no budget`);
      }
      await auditorEvent.success();
      res.status(204).end();
    } catch (error) {
      await auditorEvent.fail({ error: error as Error });
      throw error;
    }
  });

  router.get(`${entityPath}/budget/changes`, async (req, res) => {
    const credentials = await httpAuth.credentials(req);
    const entity = await loadEntity(req, credentials);
    res.json({
      items: await store.listChanges(toBudgetKey(stringifyEntityRef(entity))),
    });
  });

  router.get('/chargeback', async (req, res) => {
    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const [decision] = await permissions.authorize(
      [{ permission: actionsBudgetChargebackReadPermission }],
      { credentials },
    );
    if (decision.result !== AuthorizeResult.ALLOW) {
      throw new NotAllowedError(
        'You are not allowed to read chargeback reports',
      );
    }
    const period = req.query.period ?? service.currentPeriod();
    if (!isBillingPeriod(period)) {
      throw new InputError('period must be formatted as YYYY-MM');
    }
    const report = await service.getChargebackReport(period);
    if (req.query.format === 'csv') {
      res
        .status(200)
        .type('text/csv')
        .attachment(`github-actions-chargeback-${period}.csv`)
        .send(chargebackReportToCsv(report));
      return;
    }
    res.json(report);
  });

  return router;
}
