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
  BillingPeriod,
  parseBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';

export function formatMoney(
  amount: number,
  currency: string,
  options?: { compact?: boolean },
): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      ...(options?.compact
        ? { notation: 'compact', maximumFractionDigits: 1 }
        : {}),
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(
    value,
  );
}

export function formatPercent(value: number): string {
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: value >= 10 ? 0 : 1,
  }).format(value)}%`;
}

export function formatPeriod(
  period: BillingPeriod,
  style: 'short' | 'long' = 'long',
): string {
  const { year, month } = parseBillingPeriod(period);
  return new Intl.DateTimeFormat(undefined, {
    month: style === 'short' ? 'short' : 'long',
    year: style === 'short' ? undefined : 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

const SKU_LABELS: Record<string, string> = {
  actions_linux: 'Linux runners',
  actions_windows: 'Windows runners',
  actions_macos: 'macOS runners',
  actions_storage: 'Artifact & cache storage',
};

/** A readable name for a GitHub Actions SKU, such as `actions_linux_4_core`. */
export function formatSku(sku: string): string {
  if (SKU_LABELS[sku]) {
    return SKU_LABELS[sku];
  }
  const label = sku
    .replace(/^actions_/, '')
    .split('_')
    .map(part => (part === 'macos' ? 'macOS' : part))
    .join(' ');
  return label.charAt(0).toLocaleUpperCase() + label.slice(1);
}

/**
 * Parses an amount the way people type or paste it: "1500", "1,500.50",
 * "$1,500" or "1 500". Returns undefined unless it is a non-negative amount
 * with at most two decimals.
 */
export function parseAmount(text: string): number | undefined {
  // Drop a leading currency symbol or code, then spaces and grouping commas
  const cleaned = text
    .trim()
    .replace(/^(?:[A-Za-z]{3}|[$€£¥])\s*/, '')
    .replace(/[\s,]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned) && !/^\.\d{1,2}$/.test(cleaned)) {
    return undefined;
  }
  return Number(cleaned);
}

/**
 * Returns the GitHub organization when every "org/repo" slug belongs to the
 * same one, so tables can show short repository names.
 */
export function sharedRepositoryOwner(slugs: string[]): string | undefined {
  const owners = new Set(slugs.map(slug => slug.split('/')[0]));
  if (owners.size !== 1 || slugs.some(slug => !slug.includes('/'))) {
    return undefined;
  }
  return [...owners][0];
}

/** Parses "50, 80, 100" into sorted, unique whole percentages. */
export function parseThresholds(text: string): number[] | undefined {
  const parts = text
    .split(/[\s,]+/)
    .map(p => p.replace(/%$/, ''))
    .filter(Boolean);
  const values = parts.map(Number);
  if (values.some(v => !Number.isInteger(v) || v < 1 || v > 1000)) {
    return undefined;
  }
  return [...new Set(values)].sort((a, b) => a - b);
}
