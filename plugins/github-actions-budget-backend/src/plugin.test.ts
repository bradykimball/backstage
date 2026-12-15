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
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { Entity } from '@backstage/catalog-model';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import { notificationService } from '@backstage/plugin-notifications-node';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import {
  EntityActionsUsageSummary,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import {
  actionsBudgetUsageProviderExtensionPoint,
  ActionsUsageRecord,
} from '@internal/plugin-github-actions-budget-node';
import request from 'supertest';
import { githubActionsBudgetPlugin } from './plugin';

const period = toBillingPeriod(new Date());

const component = (
  name: string,
  owner: string,
  slug: string,
  annotations: Record<string, string> = {},
): Entity => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: {
    name,
    annotations: { 'github.com/project-slug': slug, ...annotations },
  },
  spec: { type: 'service', owner, lifecycle: 'production' },
  relations: [{ type: 'ownedBy', targetRef: owner }],
});

const entities: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Group',
    metadata: {
      name: 'team-a',
      title: 'Team A',
      annotations: { 'example.com/cost-center': 'CC-100' },
    },
    spec: { type: 'team', children: [] },
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Group',
    metadata: { name: 'finops' },
    spec: { type: 'team', children: [] },
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'User',
    metadata: { name: 'alice' },
    spec: {},
  },
  component('web', 'group:default/team-a', 'acme/web'),
  component('web-docs', 'group:default/team-a', 'Acme/Web'),
  component('api', 'group:default/team-a', 'acme/api'),
  component('other', 'group:default/team-b', 'acme/other'),
];

const usage: ActionsUsageRecord[] = [
  ['acme/web', 60],
  ['acme/api', 30],
  ['acme/other', 500],
].map(([repository, netAmount]) => ({
  date: `${period}-01`,
  organization: 'acme',
  repository: repository as string,
  sku: 'actions_linux',
  unitType: 'Minutes',
  quantity: (netAmount as number) * 100,
  grossAmount: netAmount as number,
  netAmount: netAmount as number,
}));

const memberships: Record<string, string[]> = {
  'user:default/alice': ['user:default/alice', 'group:default/team-a'],
  'user:default/bob': ['user:default/bob'],
  'user:default/fran': ['user:default/fran', 'group:default/finops'],
};

async function startBackend(options?: { permission?: AuthorizeResult }) {
  const send = jest.fn().mockResolvedValue(undefined);
  const scheduler = mockServices.scheduler.mock();

  const testUsageModule = createBackendModule({
    pluginId: 'github-actions-budget',
    moduleId: 'test-usage',
    register(reg) {
      reg.registerInit({
        deps: { usage: actionsBudgetUsageProviderExtensionPoint },
        async init({ usage: ext }) {
          ext.setUsageProvider({
            name: 'test',
            getUsage: async ({ period: p }) => (p === period ? usage : []),
          });
        },
      });
    },
  });

  const { server } = await startTestBackend({
    features: [
      githubActionsBudgetPlugin,
      testUsageModule,
      catalogServiceMock.factory({ entities }),
      scheduler.factory,
      mockServices.rootConfig.factory({
        data: {
          githubActionsBudget: {
            adminGroups: ['group:default/finops'],
            chargebackCodeAnnotation: 'example.com/cost-center',
            ingestion: { backfillMonths: 0 },
          },
        },
      }),
      mockServices.permissions.factory({
        result:
          (options?.permission as
            | AuthorizeResult.ALLOW
            | AuthorizeResult.DENY
            | undefined) ?? AuthorizeResult.ALLOW,
      }),
      createServiceFactory({
        service: coreServices.userInfo,
        deps: {},
        factory: () => ({
          async getUserInfo(credentials: any) {
            const userEntityRef = credentials.principal.userEntityRef;
            return {
              userEntityRef,
              ownershipEntityRefs: memberships[userEntityRef] ?? [
                userEntityRef,
              ],
            };
          },
        }),
      }),
      createServiceFactory({
        service: notificationService,
        deps: {},
        factory: () => ({ send }),
      }),
    ],
  });

  const task = scheduler.scheduleTask.mock.calls[0][0];
  const runTask = () => task.fn(new AbortController().signal);

  return { server, send, runTask };
}

const asUser = (name: string) =>
  mockCredentials.user.header(`user:default/${name}`);

describe('githubActionsBudgetPlugin', () => {
  it('lets a team set its budget, see its usage and get alerted', async () => {
    const { server, send, runTask } = await startBackend();
    await runTask();

    const summaryUrl =
      '/api/github-actions-budget/entity/default/group/team-a/summary';
    const budgetUrl =
      '/api/github-actions-budget/entity/default/group/team-a/budget';

    // Before a budget is set: usage of the team's repos only, deduplicated
    let res = await request(server)
      .get(summaryUrl)
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(200);
    let summary: EntityActionsUsageSummary = res.body;
    expect(summary.repositories).toEqual(['acme/api', 'acme/web']);
    expect(summary.budget).toBeUndefined();
    expect(summary.canEdit).toBe(true);
    expect(summary.current).toMatchObject({
      period,
      netAmount: 90,
      status: 'no-budget',
    });
    expect(summary.history).toHaveLength(12);
    expect(summary.byRepository.map(r => r.key)).toEqual([
      'acme/web',
      'acme/api',
    ]);
    expect(summary.source).toBe('test');

    // Someone outside the team can look but not change it
    res = await request(server)
      .get(summaryUrl)
      .set('Authorization', asUser('bob'));
    expect(res.body.canEdit).toBe(false);
    res = await request(server)
      .put(budgetUrl)
      .set('Authorization', asUser('bob'))
      .send({ monthlyBudget: 1000 });
    expect(res.status).toBe(403);

    // Invalid budgets are refused
    res = await request(server)
      .put(budgetUrl)
      .set('Authorization', asUser('alice'))
      .send({ monthlyBudget: -5 });
    expect(res.status).toBe(400);

    // A team member sets it; the chargeback code defaults from the annotation
    res = await request(server)
      .put(budgetUrl)
      .set('Authorization', asUser('alice'))
      .send({ monthlyBudget: 100, alertThresholds: [100, 50, 50] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      entityRef: 'group:default/team-a',
      monthlyBudget: 100,
      alertThresholds: [50, 100],
      chargebackCode: 'CC-100',
      updatedBy: 'user:default/alice',
    });

    res = await request(server)
      .get(summaryUrl)
      .set('Authorization', asUser('alice'));
    summary = res.body;
    expect(summary.current.percentUsed).toBe(90);
    expect(summary.current.status).toBe('warning');
    expect(summary.history[summary.history.length - 1].budget).toBe(100);

    // The next ingestion notifies the team once about crossing 50%
    await runTask();
    await runTask();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      recipients: { type: 'entity', entityRef: 'group:default/team-a' },
      payload: expect.objectContaining({
        title: 'Team A: GitHub Actions spend reached 50% of budget',
        link: '/catalog/default/group/team-a/actions-budget',
        severity: 'normal',
      }),
    });

    // An admin group member can change any budget
    res = await request(server)
      .put(budgetUrl)
      .set('Authorization', asUser('fran'))
      .send({ monthlyBudget: 80, chargebackCode: 'PRJ-9' });
    expect(res.status).toBe(200);

    res = await request(server)
      .get(`${budgetUrl}/changes`)
      .set('Authorization', asUser('bob'));
    expect(res.body.items.map((c: any) => c.changedBy)).toEqual([
      'user:default/fran',
      'user:default/alice',
    ]);

    // Chargeback report, as JSON and CSV
    res = await request(server)
      .get(`/api/github-actions-budget/chargeback?period=${period}`)
      .set('Authorization', asUser('fran'));
    expect(res.body.rows).toEqual([
      expect.objectContaining({
        entityRef: 'group:default/team-a',
        chargebackCode: 'PRJ-9',
        monthlyBudget: 80,
        netAmount: 90,
        overage: 10,
        status: 'over',
      }),
    ]);
    res = await request(server)
      .get(`/api/github-actions-budget/chargeback?period=${period}&format=csv`)
      .set('Authorization', asUser('fran'));
    expect(res.get('content-type')).toMatch(/text\/csv/);
    expect(res.text.split('\r\n')[1]).toBe(
      `${period},group:default/team-a,PRJ-9,USD,80.00,90.00,90.00,10.00,112.50,over,acme/api acme/web`,
    );

    // Removing the budget
    res = await request(server)
      .delete(budgetUrl)
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(204);
    res = await request(server)
      .delete(budgetUrl)
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(404);
  });

  it('supports budgets for a single component', async () => {
    const { server, runTask } = await startBackend();
    await runTask();
    const res = await request(server)
      .get('/api/github-actions-budget/entity/default/component/other/summary')
      .set('Authorization', asUser('bob'));
    expect(res.status).toBe(200);
    expect(res.body.repositories).toEqual(['acme/other']);
    expect(res.body.current.netAmount).toBe(500);
    expect(res.body.canEdit).toBe(false);
  });

  it('rejects entities that cannot have a budget', async () => {
    const { server } = await startBackend();
    let res = await request(server)
      .get('/api/github-actions-budget/entity/default/user/alice/summary')
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(400);
    res = await request(server)
      .get('/api/github-actions-budget/entity/default/group/nope/summary')
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(404);
    res = await request(server)
      .get(
        '/api/github-actions-budget/entity/default/group/team-a/summary?months=99',
      )
      .set('Authorization', asUser('alice'));
    expect(res.status).toBe(400);
  });

  it('enforces the permission framework', async () => {
    const { server } = await startBackend({
      permission: AuthorizeResult.DENY,
    });
    let res = await request(server)
      .put('/api/github-actions-budget/entity/default/group/team-a/budget')
      .set('Authorization', asUser('alice'))
      .send({ monthlyBudget: 100 });
    expect(res.status).toBe(403);
    res = await request(server)
      .get('/api/github-actions-budget/chargeback')
      .set('Authorization', asUser('fran'));
    expect(res.status).toBe(403);
  });
});
