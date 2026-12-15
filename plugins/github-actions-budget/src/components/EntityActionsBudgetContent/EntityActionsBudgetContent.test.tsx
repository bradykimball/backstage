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

import { Entity } from '@backstage/catalog-model';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import {
  EntityProvider,
  entityRouteRef,
} from '@backstage/plugin-catalog-react';
import {
  EntityActionsUsageSummary,
  listBillingPeriods,
} from '@internal/plugin-github-actions-budget-common';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ActionsBudgetApi,
  actionsBudgetApiRef,
} from '../../api/ActionsBudgetApi';
import { EntityActionsBudgetContent } from './EntityActionsBudgetContent';

const entity: Entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Group',
  metadata: { name: 'team-a', namespace: 'default' },
  spec: { type: 'team' },
};

const periods = listBillingPeriods('2026-12', 12);

function makeSummary(
  overrides: Partial<EntityActionsUsageSummary> = {},
): EntityActionsUsageSummary {
  return {
    entityRef: 'group:default/team-a',
    currency: 'USD',
    repositories: ['acme/api', 'acme/web'],
    current: {
      period: '2026-12',
      netAmount: 412.5,
      grossAmount: 430,
      quantity: 52000,
      forecastAmount: 852.5,
      daysElapsed: 15,
      daysInPeriod: 31,
      status: 'no-budget',
    },
    history: periods.map((period, i) => ({
      period,
      netAmount: i === 11 ? 412.5 : 500 + i * 10,
      grossAmount: i === 11 ? 430 : 520 + i * 10,
      quantity: 50000,
    })),
    byRepository: [
      {
        key: 'acme/web',
        netAmount: 300,
        grossAmount: 310,
        quantity: 40000,
        unitType: 'Minutes',
      },
      {
        key: 'acme/api',
        netAmount: 112.5,
        grossAmount: 120,
        quantity: 12000,
        unitType: 'Minutes',
      },
    ],
    bySku: [
      {
        key: 'actions_linux',
        netAmount: 412.5,
        grossAmount: 430,
        quantity: 52000,
        unitType: 'Minutes',
      },
    ],
    source: 'github',
    lastIngestedAt: '2026-12-15T06:00:00Z',
    canEdit: true,
    ...overrides,
  };
}

function makeApi(summary: EntityActionsUsageSummary) {
  return {
    getEntitySummary: jest.fn().mockResolvedValue(summary),
    setBudget: jest.fn().mockResolvedValue({}),
    deleteBudget: jest.fn().mockResolvedValue(undefined),
    getBudgetChanges: jest.fn().mockResolvedValue([]),
    getChargebackReport: jest.fn(),
    downloadChargebackCsv: jest.fn(),
  } satisfies jest.Mocked<ActionsBudgetApi>;
}

function render(api: ReturnType<typeof makeApi>) {
  return renderInTestApp(
    <EntityProvider entity={entity}>
      <EntityActionsBudgetContent />
    </EntityProvider>,
    {
      apis: [[actionsBudgetApiRef, api]],
      mountedRoutes: { '/catalog/:namespace/:kind/:name': entityRouteRef },
    },
  );
}

describe('<EntityActionsBudgetContent />', () => {
  it('shows this month, the history and the breakdowns', async () => {
    const api = makeApi(makeSummary());
    render(api);

    expect(await screen.findByText('Spent this month')).toBeInTheDocument();
    expect(api.getEntitySummary).toHaveBeenCalledWith(
      { kind: 'Group', namespace: 'default', name: 'team-a' },
      { months: 12 },
    );
    expect(screen.getAllByText('$412.50').length).toBeGreaterThan(0);
    expect(screen.getByText('Not set')).toBeInTheDocument();
    expect(screen.getByText('$852.50')).toBeInTheDocument();
    expect(
      screen.getByRole('grid', { name: 'Monthly GitHub Actions spend' }),
    ).toBeInTheDocument();
    expect(screen.getByText('web')).toBeInTheDocument();
    expect(
      screen.getByText('All in the acme organization'),
    ).toBeInTheDocument();
    expect(screen.getByText('Linux runners')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Set budget' }),
    ).toBeInTheDocument();
  });

  it('shows where spend stands against the budget', async () => {
    const api = makeApi(
      makeSummary({
        budget: {
          entityRef: 'group:default/team-a',
          monthlyBudget: 500,
          alertThresholds: [50, 80, 100],
          chargebackCode: 'PRJ-1234',
          createdBy: 'user:default/alice',
          createdAt: '2026-11-01T00:00:00Z',
          updatedBy: 'user:default/alice',
          updatedAt: '2026-11-01T00:00:00Z',
        },
        current: {
          ...makeSummary().current,
          percentUsed: 82.5,
          status: 'warning',
        },
      }),
    );
    render(api);

    expect(await screen.findByText('At risk')).toBeInTheDocument();
    expect(screen.getByText(/charged back to PRJ-1234/)).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '83');
    expect(screen.getByText('$87.50')).toBeInTheDocument(); // remaining
    expect(
      screen.getByRole('button', { name: 'Edit budget' }),
    ).toBeInTheDocument();
  });

  it('lets an owner set a budget', async () => {
    const api = makeApi(makeSummary());
    render(api);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Set budget' }),
    );
    const amount = await screen.findByRole('textbox', {
      name: /Monthly budget/,
    });
    await userEvent.clear(amount);
    await userEvent.type(amount, '750');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Chargeback code' }),
      'PRJ-42',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save budget' }));

    await waitFor(() =>
      expect(api.setBudget).toHaveBeenCalledWith(
        { kind: 'Group', namespace: 'default', name: 'team-a' },
        {
          monthlyBudget: 750,
          alertThresholds: [50, 80, 100],
          chargebackCode: 'PRJ-42',
          notes: undefined,
        },
      ),
    );
    // The summary is reloaded after saving
    await waitFor(() => expect(api.getEntitySummary).toHaveBeenCalledTimes(2));
  });

  it('hides editing from people who are not owners', async () => {
    render(makeApi(makeSummary({ canEdit: false })));
    expect(
      await screen.findByText('Only owners of this entity can set its budget.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set budget' })).toBeNull();
  });

  it('flags generated demo data', async () => {
    render(makeApi(makeSummary({ source: 'mock' })));
    expect(await screen.findByText('Demo data')).toBeInTheDocument();
  });

  it('reports load errors', async () => {
    const api = makeApi(makeSummary());
    api.getEntitySummary.mockRejectedValue(new Error('Backend unavailable'));
    render(api);
    expect(
      await screen.findByText('Could not load GitHub Actions usage'),
    ).toBeInTheDocument();
    expect(screen.getByText('Backend unavailable')).toBeInTheDocument();
  });
});
