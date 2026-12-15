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

import { Config } from '@backstage/config';
import { ResponseError } from '@backstage/errors';
import {
  DefaultGithubCredentialsProvider,
  GithubCredentialsProvider,
  ScmIntegrations,
} from '@backstage/integration';
import {
  BillingPeriod,
  parseBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import {
  ActionsUsageProvider,
  ActionsUsageRecord,
} from '@internal/plugin-github-actions-budget-node';

/** A line item of GitHub's enhanced billing usage report. */
type GithubUsageItem = {
  date: string;
  product: string;
  sku: string;
  quantity: number;
  unitType: string;
  pricePerUnit: number;
  grossAmount: number;
  discountAmount: number;
  netAmount: number;
  organizationName: string;
  repositoryName?: string;
};

/**
 * Normalizes a repository name from the usage report to `owner/repo`.
 * GitHub reports either the bare name or `owner/repo`.
 */
export function toRepositorySlug(
  organization: string,
  repositoryName: string | undefined | null,
): string | undefined {
  if (!repositoryName) {
    return undefined;
  }
  const slug = repositoryName.includes('/')
    ? repositoryName
    : `${organization}/${repositoryName}`;
  return slug.toLowerCase();
}

/**
 * Reads GitHub Actions usage from GitHub's enhanced billing platform:
 * `GET /organizations/{org}/settings/billing/usage`.
 *
 * The credentials of the matching `integrations.github` entry must be an
 * organization owner's or billing manager's token, or a GitHub App with read
 * access to the organization's administration.
 */
export class GithubBillingUsageProvider implements ActionsUsageProvider {
  readonly name = 'github';

  static fromConfig(
    config: Config,
    options?: { fetch?: typeof fetch },
  ): GithubBillingUsageProvider {
    const host =
      config.getOptionalString('githubActionsBudget.github.host') ??
      'github.com';
    const organizations = config.getStringArray(
      'githubActionsBudget.github.organizations',
    );
    const integrations = ScmIntegrations.fromConfig(config);
    const integration = integrations.github.byHost(host);
    if (!integration) {
      throw new Error(
        `githubActionsBudget.github.host '${host}' has no matching entry in integrations.github`,
      );
    }
    return new GithubBillingUsageProvider({
      host,
      apiBaseUrl: integration.config.apiBaseUrl ?? 'https://api.github.com',
      organizations,
      credentialsProvider:
        DefaultGithubCredentialsProvider.fromIntegrations(integrations),
      fetch: options?.fetch,
    });
  }

  private readonly fetch: typeof fetch;

  constructor(
    private readonly options: {
      host: string;
      apiBaseUrl: string;
      organizations: string[];
      credentialsProvider: GithubCredentialsProvider;
      fetch?: typeof fetch;
    },
  ) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  async getUsage(options: {
    period: BillingPeriod;
    signal?: AbortSignal;
  }): Promise<ActionsUsageRecord[]> {
    const records: ActionsUsageRecord[] = [];
    for (const org of this.options.organizations) {
      const items = await this.fetchOrganizationUsage(org, options);
      for (const item of items) {
        if (item.product?.toLowerCase() !== 'actions') {
          continue;
        }
        const date = String(item.date).slice(0, 10);
        if (!date.startsWith(options.period)) {
          continue;
        }
        const organization = item.organizationName || org;
        records.push({
          date,
          organization,
          repository: toRepositorySlug(organization, item.repositoryName),
          sku: item.sku,
          unitType: item.unitType,
          quantity: Number(item.quantity) || 0,
          grossAmount: Number(item.grossAmount) || 0,
          netAmount: Number(item.netAmount) || 0,
        });
      }
    }
    return records;
  }

  private async fetchOrganizationUsage(
    org: string,
    options: { period: BillingPeriod; signal?: AbortSignal },
  ): Promise<GithubUsageItem[]> {
    const { year, month } = parseBillingPeriod(options.period);
    const { headers } = await this.options.credentialsProvider.getCredentials({
      url: `https://${this.options.host}/${encodeURIComponent(org)}`,
    });
    const url = new URL(
      `${this.options.apiBaseUrl.replace(
        /\/$/,
        '',
      )}/organizations/${encodeURIComponent(org)}/settings/billing/usage`,
    );
    url.searchParams.set('year', String(year));
    url.searchParams.set('month', String(month));

    const response = await this.fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...headers,
      },
      signal: options.signal,
    });
    if (!response.ok) {
      throw await ResponseError.fromResponse(response);
    }
    const body = (await response.json()) as { usageItems?: GithubUsageItem[] };
    return body.usageItems ?? [];
  }
}
