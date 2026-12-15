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

import { renderInTestApp } from '@backstage/frontend-test-utils';
import { entityRouteRef } from '@backstage/plugin-catalog-react';
import { toBillingPeriod } from '@internal/plugin-github-actions-budget-common';
import { screen } from '@testing-library/react';
import { actionsBudgetApiRef } from '../../api/ActionsBudgetApi';
import { ChargebackPage } from './ChargebackPage';

function makeApi() {
  return {
    getEntitySummary: jest.fn(),
    setBudget: jest.fn(),
    deleteBudget: jest.fn(),
    getBudgetChanges: jest.fn(),
    getChargebackReport: jest.fn().mockResolvedValue({
      period: toBillingPeriod(new Date()),
      currency: 'USD',
      rows: [
        {
          entityRef: 'group:default/team-a',
          chargebackCode: 'PRJ-1234',
          monthlyBudget: 500,
          netAmount: 612.4,
          grossAmount: 640,
          overage: 112.4,
          percentUsed: 122.48,
          status: 'over',
          repositories: ['acme/web'],
        },
      ],
      totals: { monthlyBudget: 500, netAmount: 612.4, overage: 112.4 },
      lastIngestedAt: '2026-12-15T06:00:00Z',
    }),
    downloadChargebackCsv: jest.fn(),
  };
}

const options = (api: ReturnType<typeof makeApi>) => ({
  apis: [[actionsBudgetApiRef, api]] as const,
  mountedRoutes: { '/catalog/:namespace/:kind/:name': entityRouteRef },
});

describe('<ChargebackPage />', () => {
  it('lists spend and overage by chargeback code', async () => {
    const api = makeApi();
    renderInTestApp(<ChargebackPage />, options(api));

    expect(await screen.findByText('PRJ-1234')).toBeInTheDocument();
    expect(api.getChargebackReport).toHaveBeenCalledWith(
      toBillingPeriod(new Date()),
    );
    expect(screen.getAllByText('$112.40')).toHaveLength(2);
    // Once as the column header, once as the row's status
    expect(screen.getAllByText('Over budget')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
  });

  it('explains a missing permission', async () => {
    const api = makeApi();
    api.getChargebackReport.mockRejectedValue(
      new Error('Request failed with 403 Forbidden'),
    );
    renderInTestApp(<ChargebackPage />, options(api));
    expect(
      await screen.findByText(/github-actions-budget.chargeback.read/),
    ).toBeInTheDocument();
  });
});
