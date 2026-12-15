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

/**
 * A billing period, formatted as `YYYY-MM` (UTC).
 *
 * @public
 */
export type BillingPeriod = string;

const PERIOD_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Returns true if the value is a valid `YYYY-MM` billing period.
 *
 * @public
 */
export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return typeof value === 'string' && PERIOD_PATTERN.test(value);
}

/**
 * Returns the billing period (UTC) that a date falls in.
 *
 * @public
 */
export function toBillingPeriod(date: Date): BillingPeriod {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Splits a billing period into its numeric year and month (1-12).
 *
 * @public
 */
export function parseBillingPeriod(period: BillingPeriod): {
  year: number;
  month: number;
} {
  const match = PERIOD_PATTERN.exec(period);
  if (!match) {
    throw new TypeError(`Invalid billing period '${period}', expected YYYY-MM`);
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

/**
 * Moves a billing period by a number of months (negative to go back).
 *
 * @public
 */
export function shiftBillingPeriod(
  period: BillingPeriod,
  months: number,
): BillingPeriod {
  const { year, month } = parseBillingPeriod(period);
  return toBillingPeriod(new Date(Date.UTC(year, month - 1 + months, 1)));
}

/**
 * Lists `count` consecutive billing periods, oldest first, ending with
 * `last`.
 *
 * @public
 */
export function listBillingPeriods(
  last: BillingPeriod,
  count: number,
): BillingPeriod[] {
  const periods: BillingPeriod[] = [];
  for (let i = count - 1; i >= 0; i--) {
    periods.push(shiftBillingPeriod(last, -i));
  }
  return periods;
}

/**
 * The number of days in a billing period.
 *
 * @public
 */
export function daysInBillingPeriod(period: BillingPeriod): number {
  const { year, month } = parseBillingPeriod(period);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
