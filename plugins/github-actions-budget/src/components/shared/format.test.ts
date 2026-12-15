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

import { niceScale } from '../EntityActionsBudgetContent/SpendHistoryChart';
import { isActionsBudgetAvailable } from '../../plugin';
import {
  formatSku,
  parseAmount,
  parseThresholds,
  sharedRepositoryOwner,
} from './format';

describe('parseThresholds', () => {
  it('parses, sorts and de-duplicates percentages', () => {
    expect(parseThresholds('100, 50,80 50%')).toEqual([50, 80, 100]);
    expect(parseThresholds('')).toEqual([]);
  });

  it('rejects anything but whole percentages from 1 to 1000', () => {
    expect(parseThresholds('50, abc')).toBeUndefined();
    expect(parseThresholds('0')).toBeUndefined();
    expect(parseThresholds('12.5')).toBeUndefined();
  });
});

describe('parseAmount', () => {
  it('accepts amounts as people type or paste them', () => {
    expect(parseAmount('1500')).toBe(1500);
    expect(parseAmount('1,500.50')).toBe(1500.5);
    expect(parseAmount('$1,500')).toBe(1500);
    expect(parseAmount(' 1 500 ')).toBe(1500);
    expect(parseAmount('USD 250.5')).toBe(250.5);
    expect(parseAmount('0')).toBe(0);
  });

  it('rejects anything that is not a plain non-negative amount', () => {
    expect(parseAmount('')).toBeUndefined();
    expect(parseAmount('-5')).toBeUndefined();
    expect(parseAmount('1.234')).toBeUndefined();
    expect(parseAmount('12abc')).toBeUndefined();
    expect(parseAmount('1.2.3')).toBeUndefined();
  });
});

describe('sharedRepositoryOwner', () => {
  it('finds the organization only when every repository shares it', () => {
    expect(sharedRepositoryOwner(['acme/web', 'acme/api'])).toBe('acme');
    expect(sharedRepositoryOwner(['acme/web', 'other/api'])).toBeUndefined();
    expect(sharedRepositoryOwner(['acme/web', 'api'])).toBeUndefined();
    expect(sharedRepositoryOwner([])).toBeUndefined();
  });
});

describe('formatSku', () => {
  it('names known and unknown SKUs', () => {
    expect(formatSku('actions_linux')).toBe('Linux runners');
    expect(formatSku('actions_linux_16_core')).toBe('Linux 16 core');
    expect(formatSku('actions_macos_12_core')).toBe('MacOS 12 core');
  });
});

describe('niceScale', () => {
  it('picks round tick steps and the smallest axis limit that fits', () => {
    expect(niceScale(0)).toEqual({ max: 1, step: 0.25 });
    expect(niceScale(250)).toEqual({ max: 300, step: 100 });
    expect(niceScale(873)).toEqual({ max: 1000, step: 250 });
    expect(niceScale(1200)).toEqual({ max: 1500, step: 500 });
    expect(niceScale(41)).toEqual({ max: 60, step: 20 });
    expect(niceScale(0.3)).toEqual({ max: 0.3, step: 0.1 });
  });
});

describe('isActionsBudgetAvailable', () => {
  it('offers the tab on groups and on repository-linked entities', () => {
    const entity = (kind: string, annotations?: Record<string, string>) => ({
      apiVersion: 'backstage.io/v1alpha1',
      kind,
      metadata: { name: 'x', annotations },
    });
    expect(isActionsBudgetAvailable(entity('Group'))).toBe(true);
    expect(
      isActionsBudgetAvailable(
        entity('Component', { 'github.com/project-slug': 'acme/web' }),
      ),
    ).toBe(true);
    expect(isActionsBudgetAvailable(entity('Component'))).toBe(false);
    expect(isActionsBudgetAvailable(entity('User'))).toBe(false);
  });
});
