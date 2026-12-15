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

import { ConfigReader } from '@backstage/config';
import {
  GithubBillingUsageProvider,
  toRepositorySlug,
} from './GithubBillingUsageProvider';
import { HttpUsageProvider } from './HttpUsageProvider';
import { MockUsageProvider } from './MockUsageProvider';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('toRepositorySlug', () => {
  it('normalizes bare and qualified names', () => {
    expect(toRepositorySlug('Acme', 'Web')).toBe('acme/web');
    expect(toRepositorySlug('acme', 'Other/Web')).toBe('other/web');
    expect(toRepositorySlug('acme', '')).toBeUndefined();
    expect(toRepositorySlug('acme', undefined)).toBeUndefined();
  });
});

describe('GithubBillingUsageProvider', () => {
  const usageItems = [
    {
      date: '2026-11-03T00:00:00Z',
      product: 'Actions',
      sku: 'actions_linux',
      quantity: 1200,
      unitType: 'Minutes',
      pricePerUnit: 0.006,
      grossAmount: 7.2,
      discountAmount: 2.2,
      netAmount: 5,
      organizationName: 'acme',
      repositoryName: 'web',
    },
    {
      date: '2026-11-03',
      product: 'Packages',
      sku: 'packages_storage',
      quantity: 1,
      unitType: 'GigabyteHours',
      pricePerUnit: 0.1,
      grossAmount: 0.1,
      discountAmount: 0,
      netAmount: 0.1,
      organizationName: 'acme',
      repositoryName: 'web',
    },
  ];

  it('reads Actions line items for each organization', async () => {
    const fetchMock = jest.fn(async (_url: URL | RequestInfo) =>
      jsonResponse({ usageItems }),
    );
    const config = new ConfigReader({
      integrations: { github: [{ host: 'github.com', token: 'secret' }] },
      githubActionsBudget: {
        github: { organizations: ['acme', 'acme-labs'] },
      },
    });
    const provider = GithubBillingUsageProvider.fromConfig(config, {
      fetch: fetchMock as unknown as typeof fetch,
    });

    const records = await provider.getUsage({ period: '2026-11' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(url.toString()).toBe(
      'https://api.github.com/organizations/acme/settings/billing/usage?year=2026&month=11',
    );
    expect(init.headers).toMatchObject({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: expect.stringContaining('secret'),
    });
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      date: '2026-11-03',
      organization: 'acme',
      repository: 'acme/web',
      sku: 'actions_linux',
      unitType: 'Minutes',
      quantity: 1200,
      grossAmount: 7.2,
      netAmount: 5,
    });
  });

  it('fails clearly without permission', async () => {
    const provider = GithubBillingUsageProvider.fromConfig(
      new ConfigReader({
        integrations: { github: [{ host: 'github.com', token: 'secret' }] },
        githubActionsBudget: { github: { organizations: ['acme'] } },
      }),
      {
        fetch: (async () =>
          jsonResponse(
            { message: 'Must have admin rights' },
            403,
          )) as unknown as typeof fetch,
      },
    );
    await expect(provider.getUsage({ period: '2026-11' })).rejects.toThrow(
      /403/,
    );
  });

  it('requires a matching GitHub integration', () => {
    expect(() =>
      GithubBillingUsageProvider.fromConfig(
        new ConfigReader({
          integrations: { github: [{ host: 'github.com' }] },
          githubActionsBudget: {
            github: { host: 'ghe.example.com', organizations: ['acme'] },
          },
        }),
      ),
    ).toThrow(/no matching entry/);
  });
});

describe('HttpUsageProvider', () => {
  it('reads the documented contract', async () => {
    const fetchMock = jest.fn(async () =>
      jsonResponse({
        items: [
          {
            date: '2026-11-03',
            organization: 'acme',
            repository: 'Acme/Web',
            sku: 'actions_linux',
            unitType: 'Minutes',
            quantity: 10,
            grossAmount: 0.06,
            netAmount: 0.06,
          },
          {
            date: '2026-10-31',
            organization: 'acme',
            sku: 'actions_linux',
            unitType: 'Minutes',
            quantity: 10,
            grossAmount: 0.06,
            netAmount: 0.06,
          },
        ],
      }),
    );
    const provider = HttpUsageProvider.fromConfig(
      new ConfigReader({
        githubActionsBudget: {
          http: { url: 'https://usage.example.com/api/actions', token: 't0k' },
        },
      }),
      { fetch: fetchMock as unknown as typeof fetch },
    );

    const records = await provider.getUsage({ period: '2026-11' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(url.toString()).toBe(
      'https://usage.example.com/api/actions?period=2026-11',
    );
    expect(init.headers).toMatchObject({ Authorization: 'Bearer t0k' });
    // The October line is outside the period and dropped
    expect(records).toEqual([
      expect.objectContaining({ repository: 'acme/web', quantity: 10 }),
    ]);
  });

  it('rejects responses that break the contract', async () => {
    const provider = new HttpUsageProvider({
      url: 'https://usage.example.com/api/actions',
      fetch: (async () =>
        jsonResponse({
          items: [{ date: 'yesterday' }],
        })) as unknown as typeof fetch,
    });
    await expect(provider.getUsage({ period: '2026-11' })).rejects.toThrow(
      /did not match the expected contract/,
    );
  });
});

describe('MockUsageProvider', () => {
  it('generates stable usage up to today only', async () => {
    const provider = new MockUsageProvider({
      listRepositories: async () => ['acme/web'],
      now: () => new Date('2026-12-05T12:00:00Z'),
    });
    const first = await provider.getUsage({ period: '2026-12' });
    const second = await provider.getUsage({ period: '2026-12' });
    expect(first).toEqual(second);
    expect(new Set(first.map(r => r.date)).size).toBe(5);
    await expect(provider.getUsage({ period: '2027-01' })).resolves.toEqual([]);
  });
});
