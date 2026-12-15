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

import { Text } from '@backstage/ui';
import { BudgetStatus } from '@internal/plugin-github-actions-budget-common';
import {
  RiAlarmWarningLine,
  RiCheckboxCircleLine,
  RiErrorWarningLine,
  RiSubtractLine,
} from '@remixicon/react';
import styles from './shared.module.css';

const STATUS: Record<
  BudgetStatus,
  { label: string; Icon: typeof RiCheckboxCircleLine; className: string }
> = {
  'no-budget': {
    label: 'No budget set',
    Icon: RiSubtractLine,
    className: styles.statusNone,
  },
  ok: {
    label: 'On track',
    Icon: RiCheckboxCircleLine,
    className: styles.statusOk,
  },
  warning: {
    label: 'At risk',
    Icon: RiAlarmWarningLine,
    className: styles.statusWarning,
  },
  over: {
    label: 'Over budget',
    Icon: RiErrorWarningLine,
    className: styles.statusOver,
  },
};

/**
 * The budget status as an icon and a label, never colour alone.
 */
export function BudgetStatusBadge(props: { status: BudgetStatus }) {
  const { label, Icon, className } = STATUS[props.status];
  return (
    <Text
      as="span"
      variant="body-small"
      weight="bold"
      className={`${styles.status} ${className}`}
    >
      <Icon size={16} aria-hidden />
      {label}
    </Text>
  );
}

export function budgetStatusLabel(status: BudgetStatus): string {
  return STATUS[status].label;
}
