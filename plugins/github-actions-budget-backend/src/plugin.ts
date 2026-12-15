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
  coreServices,
  createBackendPlugin,
  readSchedulerServiceTaskScheduleDefinitionFromConfig,
  SchedulerServiceTaskScheduleDefinition,
} from '@backstage/backend-plugin-api';
import { Config } from '@backstage/config';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { notificationService } from '@backstage/plugin-notifications-node';
import { actionsBudgetPermissions } from '@internal/plugin-github-actions-budget-common';
import {
  actionsBudgetUsageProviderExtensionPoint,
  ActionsUsageProvider,
} from '@internal/plugin-github-actions-budget-node';
import { BudgetStore } from './database/BudgetStore';
import { GithubBillingUsageProvider } from './providers/GithubBillingUsageProvider';
import { HttpUsageProvider } from './providers/HttpUsageProvider';
import { MockUsageProvider } from './providers/MockUsageProvider';
import { ActionsBudgetService } from './service/ActionsBudgetService';
import { EntityRepositoryResolver } from './service/EntityRepositoryResolver';
import { createRouter } from './service/router';
import { UsageIngestor } from './service/UsageIngestor';

const DEFAULT_SCHEDULE: SchedulerServiceTaskScheduleDefinition = {
  frequency: { hours: 6 },
  timeout: { minutes: 30 },
  initialDelay: { seconds: 30 },
};

function createConfiguredProvider(
  config: Config,
  resolver: EntityRepositoryResolver,
): ActionsUsageProvider {
  const source =
    config.getOptionalString('githubActionsBudget.usageSource') ?? 'github';
  switch (source) {
    case 'github':
      return GithubBillingUsageProvider.fromConfig(config);
    case 'http':
      return HttpUsageProvider.fromConfig(config);
    case 'mock':
      return new MockUsageProvider({
        listRepositories: () => resolver.listAllRepositories(),
      });
    default:
      throw new Error(
        `Unknown githubActionsBudget.usageSource '${source}', expected github, http or mock`,
      );
  }
}

/**
 * Lets teams set a monthly GitHub Actions budget, see their usage against it
 * and its history, and gives finance a chargeback report by project code.
 *
 * @public
 */
export const githubActionsBudgetPlugin = createBackendPlugin({
  pluginId: 'github-actions-budget',
  register(env) {
    let customProvider: ActionsUsageProvider | undefined;
    env.registerExtensionPoint(actionsBudgetUsageProviderExtensionPoint, {
      setUsageProvider(provider) {
        if (customProvider) {
          throw new Error(
            'A GitHub Actions usage provider has already been set',
          );
        }
        customProvider = provider;
      },
    });

    env.registerInit({
      deps: {
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        database: coreServices.database,
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        userInfo: coreServices.userInfo,
        permissions: coreServices.permissions,
        permissionsRegistry: coreServices.permissionsRegistry,
        scheduler: coreServices.scheduler,
        auditor: coreServices.auditor,
        catalog: catalogServiceRef,
        notifications: notificationService,
      },
      async init({
        logger,
        config,
        database,
        httpRouter,
        httpAuth,
        auth,
        userInfo,
        permissions,
        permissionsRegistry,
        scheduler,
        auditor,
        catalog,
        notifications,
      }) {
        permissionsRegistry.addPermissions(actionsBudgetPermissions);

        const store = await BudgetStore.create({ database });
        const resolver = new EntityRepositoryResolver(catalog, auth);
        const provider =
          customProvider ?? createConfiguredProvider(config, resolver);
        if (provider.name === 'mock') {
          logger.warn(
            'GitHub Actions budget is using generated mock usage. Do not use usageSource: mock in production.',
          );
        }

        const service = new ActionsBudgetService({
          store,
          resolver,
          catalog,
          auth,
          logger,
          notifications:
            config.getOptionalBoolean('githubActionsBudget.notifications') ??
            true
              ? notifications
              : undefined,
          currency:
            config.getOptionalString('githubActionsBudget.currency') ?? 'USD',
          sourceName: () => provider.name,
        });

        const ingestor = new UsageIngestor({
          store,
          provider,
          logger,
          backfillMonths:
            config.getOptionalNumber(
              'githubActionsBudget.ingestion.backfillMonths',
            ) ?? 12,
        });

        const scheduleConfig = config.getOptionalConfig(
          'githubActionsBudget.ingestion.schedule',
        );
        await scheduler.scheduleTask({
          id: 'github-actions-budget-ingest-usage',
          ...(scheduleConfig
            ? readSchedulerServiceTaskScheduleDefinitionFromConfig(
                scheduleConfig,
              )
            : DEFAULT_SCHEDULE),
          fn: async signal => {
            await ingestor.run(signal);
            await service.sendThresholdAlerts();
          },
        });

        httpRouter.use(
          await createRouter({
            service,
            store,
            catalog,
            auth,
            httpAuth,
            userInfo,
            permissions,
            auditor,
            settings: {
              requireOwnership:
                config.getOptionalBoolean(
                  'githubActionsBudget.requireOwnership',
                ) ?? true,
              adminGroups:
                config.getOptionalStringArray(
                  'githubActionsBudget.adminGroups',
                ) ?? [],
              defaultAlertThresholds: config.getOptional<number[]>(
                'githubActionsBudget.defaultAlertThresholds',
              ) ?? [50, 80, 100],
              chargebackCodeAnnotation: config.getOptionalString(
                'githubActionsBudget.chargebackCodeAnnotation',
              ),
            },
          }),
        );
        httpRouter.addAuthPolicy({ path: '/health', allow: 'unauthenticated' });
      },
    });
  },
});
