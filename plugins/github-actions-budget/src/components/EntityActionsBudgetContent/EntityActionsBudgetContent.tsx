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

import { getCompoundEntityRef } from '@backstage/catalog-model';
import { useApi } from '@backstage/frontend-plugin-api';
import { EntityRefLink, useEntity } from '@backstage/plugin-catalog-react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Cell,
  CellText,
  Column,
  Flex,
  Grid,
  Row,
  Skeleton,
  TableBody,
  TableHeader,
  TableRoot,
  Text,
} from '@backstage/ui';
import {
  ActionsBudgetInput,
  EntityActionsUsageSummary,
} from '@internal/plugin-github-actions-budget-common';
import { RiPencilLine } from '@remixicon/react';
import { useState } from 'react';
import useAsyncRetry from 'react-use/esm/useAsyncRetry';
import { actionsBudgetApiRef } from '../../api/ActionsBudgetApi';
import {
  BudgetStatusBadge,
  budgetStatusLabel,
} from '../shared/BudgetStatusBadge';
import {
  formatDateTime,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPeriod,
  formatSku,
  sharedRepositoryOwner,
} from '../shared/format';
import { BudgetDialog } from './BudgetDialog';
import styles from './EntityActionsBudgetContent.module.css';
import { SpendHistoryChart } from './SpendHistoryChart';
import shared from '../shared/shared.module.css';

function StatTile(props: {
  label: string;
  value: string;
  detail?: React.ReactNode;
  hero?: boolean;
}) {
  return (
    <div className={styles.tile}>
      <Text variant="body-small" color="secondary">
        {props.label}
      </Text>
      <Text
        as="div"
        variant={props.hero ? 'title-large' : 'title-medium'}
        className={styles.tileValue}
      >
        {props.value}
      </Text>
      {props.detail && (
        <Text as="div" variant="body-small" color="secondary">
          {props.detail}
        </Text>
      )}
    </div>
  );
}

function BudgetMeter(props: { summary: EntityActionsUsageSummary }) {
  const { current, budget, currency } = props.summary;
  if (!budget || current.percentUsed === undefined) {
    return null;
  }
  const filled = Math.min(100, current.percentUsed);
  const elapsed = (current.daysElapsed / current.daysInPeriod) * 100;
  return (
    <div className={`${shared.vizRoot} ${styles.meterBlock}`}>
      <Flex justify="between" align="center">
        <BudgetStatusBadge status={current.status} />
        <Text variant="body-small" color="secondary">
          {formatPercent(current.percentUsed)} of budget used, day{' '}
          {current.daysElapsed} of {current.daysInPeriod}
        </Text>
      </Flex>
      <div
        className={styles.meter}
        role="meter"
        aria-label="Share of this month's budget used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(current.percentUsed)}
        aria-valuetext={`${formatPercent(
          current.percentUsed,
        )}, ${budgetStatusLabel(current.status)}`}
      >
        <div
          className={`${styles.meterFill} ${styles[`meter-${current.status}`]}`}
          style={{ width: `${filled}%` }}
        />
        <div
          className={styles.meterToday}
          style={{ left: `${elapsed}%` }}
          title="Share of the month elapsed"
        />
      </div>
      <Text variant="body-x-small" color="secondary">
        The marker shows how far through the month we are. A bar that reaches
        past it means spend is running ahead of the{' '}
        {formatMoney(budget.monthlyBudget, currency)} budget.
      </Text>
    </div>
  );
}

function BreakdownTable(props: {
  title: string;
  description?: string;
  label: string;
  rows: {
    key: string;
    netAmount: number;
    quantity: number;
    unitType?: string;
  }[];
  currency: string;
  total: number;
  formatKey?: (key: string) => string;
}) {
  const { rows, currency, total, formatKey = k => k } = props;
  return (
    <Card>
      <CardHeader>
        <Flex direction="column" gap="1">
          <Text variant="title-x-small">{props.title}</Text>
          {props.description && (
            <Text variant="body-small" color="secondary">
              {props.description}
            </Text>
          )}
        </Flex>
      </CardHeader>
      <CardBody>
        {rows.length === 0 ? (
          <Text variant="body-medium" color="secondary">
            No usage yet this month.
          </Text>
        ) : (
          <TableRoot aria-label={props.title}>
            <TableHeader>
              <Column isRowHeader>{props.label}</Column>
              <Column>Spend</Column>
              <Column>Share</Column>
              <Column>Usage</Column>
            </TableHeader>
            <TableBody>
              {rows.map(row => (
                <Row key={row.key} id={row.key}>
                  <Cell>
                    {/* Wraps rather than truncates: repository names often
                        share a long prefix */}
                    <Text
                      as="span"
                      variant="body-medium"
                      className={styles.wrap}
                    >
                      {formatKey(row.key)}
                    </Text>
                  </Cell>
                  <Cell>
                    <Text
                      as="span"
                      variant="body-medium"
                      className={styles.numeric}
                    >
                      {formatMoney(row.netAmount, currency)}
                    </Text>
                  </Cell>
                  <Cell>
                    <Text
                      as="span"
                      variant="body-medium"
                      className={styles.numeric}
                    >
                      {total > 0
                        ? formatPercent((row.netAmount / total) * 100)
                        : '–'}
                    </Text>
                  </Cell>
                  <Cell>
                    <Text
                      as="span"
                      variant="body-medium"
                      className={styles.numeric}
                    >
                      {formatNumber(row.quantity)}{' '}
                      {row.unitType === 'Minutes' ? 'min' : row.unitType ?? ''}
                    </Text>
                  </Cell>
                </Row>
              ))}
            </TableBody>
          </TableRoot>
        )}
      </CardBody>
    </Card>
  );
}

function HistoryTable(props: { summary: EntityActionsUsageSummary }) {
  const { history, currency } = props.summary;
  return (
    <TableRoot aria-label="Monthly GitHub Actions spend">
      <TableHeader>
        <Column isRowHeader>Month</Column>
        <Column>Spend</Column>
        <Column>Budget</Column>
        <Column>Of budget</Column>
        <Column>Minutes and units</Column>
      </TableHeader>
      <TableBody>
        {[...history].reverse().map(month => (
          <Row key={month.period} id={month.period}>
            <CellText title={formatPeriod(month.period)} />
            <Cell>
              <Text as="span" variant="body-medium" className={styles.numeric}>
                {formatMoney(month.netAmount, currency)}
              </Text>
            </Cell>
            <Cell>
              <Text as="span" variant="body-medium" className={styles.numeric}>
                {month.budget !== undefined
                  ? formatMoney(month.budget, currency)
                  : 'None'}
              </Text>
            </Cell>
            <Cell>
              <Text as="span" variant="body-medium" className={styles.numeric}>
                {month.budget
                  ? formatPercent((month.netAmount / month.budget) * 100)
                  : '–'}
              </Text>
            </Cell>
            <Cell>
              <Text as="span" variant="body-medium" className={styles.numeric}>
                {formatNumber(month.quantity)}
              </Text>
            </Cell>
          </Row>
        ))}
      </TableBody>
    </TableRoot>
  );
}

function BudgetChanges(props: { currency: string }) {
  const { entity } = useEntity();
  const api = useApi(actionsBudgetApiRef);
  const { value, loading, error } = useAsyncRetry(
    () => api.getBudgetChanges(getCompoundEntityRef(entity)),
    [api, entity],
  );
  if (loading) {
    return <Skeleton height={64} />;
  }
  if (error) {
    return <Alert status="danger" icon title={error.message} />;
  }
  if (!value?.length) {
    return (
      <Text variant="body-medium" color="secondary">
        No budget has been set yet.
      </Text>
    );
  }
  return (
    <TableRoot aria-label="Budget change history">
      <TableHeader>
        <Column isRowHeader>When</Column>
        <Column>Who</Column>
        <Column>Change</Column>
        <Column>Chargeback code</Column>
        <Column>Notes</Column>
      </TableHeader>
      <TableBody>
        {value.map(change => (
          <Row key={change.id} id={String(change.id)}>
            <CellText title={formatDateTime(change.changedAt)} />
            <Cell>
              <EntityRefLink entityRef={change.changedBy} defaultKind="user" />
            </Cell>
            <Cell>
              {change.action === 'delete'
                ? 'Removed budget'
                : `Set to ${formatMoney(
                    change.monthlyBudget ?? 0,
                    props.currency,
                  )}`}
            </Cell>
            <Cell>{change.chargebackCode ?? '–'}</Cell>
            <Cell>{change.notes ?? ''}</Cell>
          </Row>
        ))}
      </TableBody>
    </TableRoot>
  );
}

/**
 * The "Actions budget" tab of a Group or Component: this month's spend
 * against the budget, monthly history, the breakdown by repository and runner
 * type, and the budget's change log.
 */
export function EntityActionsBudgetContent() {
  const { entity } = useEntity();
  const api = useApi(actionsBudgetApiRef);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [changesKey, setChangesKey] = useState(0);

  const {
    value: summary,
    loading,
    error,
    retry,
  } = useAsyncRetry(
    () => api.getEntitySummary(getCompoundEntityRef(entity), { months: 12 }),
    [api, entity],
  );

  if (loading && !summary) {
    return (
      <Flex direction="column" gap="4">
        <Skeleton height={120} />
        <Skeleton height={280} />
      </Flex>
    );
  }
  if (error || !summary) {
    return (
      <Alert
        status="danger"
        icon
        title="Could not load GitHub Actions usage"
        description={error?.message}
      />
    );
  }

  const { current, budget, currency } = summary;
  const repositoryOwner = sharedRepositoryOwner(
    summary.byRepository.map(row => row.key),
  );
  const lastMonth = summary.history[summary.history.length - 2];
  const remaining =
    budget !== undefined ? budget.monthlyBudget - current.netAmount : undefined;

  const afterChange = () => {
    retry();
    setChangesKey(k => k + 1);
  };
  const save = async (input: ActionsBudgetInput) => {
    await api.setBudget(getCompoundEntityRef(entity), input);
    afterChange();
  };
  const remove = async () => {
    await api.deleteBudget(getCompoundEntityRef(entity));
    afterChange();
  };

  return (
    <Flex direction="column" gap="4">
      {summary.repositories.length === 0 && (
        <Alert
          status="info"
          icon
          title="No repositories found"
          description="Usage is counted for repositories linked with the github.com/project-slug annotation, on this entity or on the entities it owns."
        />
      )}
      {summary.source === 'mock' && (
        <Alert
          status="warning"
          icon
          title="Demo data"
          description="This Backstage instance uses generated usage (githubActionsBudget.usageSource: mock). The amounts are not real."
        />
      )}

      <Card>
        <CardHeader>
          <Flex justify="between" align="center">
            <Flex direction="column" gap="0.5">
              <Text variant="title-small">
                GitHub Actions · {formatPeriod(current.period)}
              </Text>
              <Text variant="body-small" color="secondary">
                {summary.repositories.length} repositor
                {summary.repositories.length === 1 ? 'y' : 'ies'}
                {budget?.chargebackCode
                  ? ` · charged back to ${budget.chargebackCode}`
                  : ''}
                {summary.lastIngestedAt
                  ? ` · usage as of ${formatDateTime(summary.lastIngestedAt)}`
                  : ' · usage not ingested yet'}
              </Text>
            </Flex>
            {summary.canEdit && (
              <Button
                variant={budget ? 'secondary' : 'primary'}
                iconStart={<RiPencilLine />}
                onPress={() => setDialogOpen(true)}
              >
                {budget ? 'Edit budget' : 'Set budget'}
              </Button>
            )}
          </Flex>
        </CardHeader>
        <CardBody>
          <Flex direction="column" gap="4">
            <Grid.Root columns={{ initial: '2', md: '4' }} gap="4">
              <StatTile
                hero
                label="Spent this month"
                value={formatMoney(current.netAmount, currency)}
                detail={
                  current.grossAmount !== current.netAmount
                    ? `${formatMoney(
                        current.grossAmount,
                        currency,
                      )} before included minutes`
                    : undefined
                }
              />
              <StatTile
                label="Monthly budget"
                value={
                  budget
                    ? formatMoney(budget.monthlyBudget, currency)
                    : 'Not set'
                }
                detail={
                  budget ? undefined : <BudgetStatusBadge status="no-budget" />
                }
              />
              <StatTile
                label="Forecast for the month"
                value={formatMoney(current.forecastAmount, currency)}
                detail="Straight-line from spend so far"
              />
              <StatTile
                label={
                  remaining !== undefined && remaining < 0
                    ? 'Over budget by'
                    : 'Remaining'
                }
                value={
                  remaining !== undefined
                    ? formatMoney(Math.abs(remaining), currency)
                    : '–'
                }
                detail={
                  lastMonth
                    ? `${formatMoney(lastMonth.netAmount, currency)} last month`
                    : undefined
                }
              />
            </Grid.Root>
            <BudgetMeter summary={summary} />
            {!budget && !summary.canEdit && (
              <Text variant="body-small" color="secondary">
                Only owners of this entity can set its budget.
              </Text>
            )}
          </Flex>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <Text variant="title-x-small">Spend over the last 12 months</Text>
        </CardHeader>
        <CardBody>
          <Flex direction="column" gap="4">
            <SpendHistoryChart
              history={summary.history}
              currency={currency}
              forecastAmount={current.forecastAmount}
            />
            <HistoryTable summary={summary} />
          </Flex>
        </CardBody>
      </Card>

      <Grid.Root columns={{ initial: '1', md: '2' }} gap="4">
        <BreakdownTable
          title="This month by repository"
          description={
            repositoryOwner
              ? `All in the ${repositoryOwner} organization`
              : undefined
          }
          label="Repository"
          rows={summary.byRepository}
          currency={currency}
          total={current.netAmount}
          formatKey={
            repositoryOwner
              ? key => key.slice(repositoryOwner.length + 1)
              : undefined
          }
        />
        <BreakdownTable
          title="This month by runner type"
          label="Runner type"
          rows={summary.bySku}
          currency={currency}
          total={current.netAmount}
          formatKey={formatSku}
        />
      </Grid.Root>

      <Card>
        <CardHeader>
          <Text variant="title-x-small">Budget changes</Text>
        </CardHeader>
        <CardBody>
          <BudgetChanges key={changesKey} currency={currency} />
        </CardBody>
      </Card>

      <BudgetDialog
        isOpen={dialogOpen}
        onClose={() => setDialogOpen(false)}
        budget={budget}
        currency={currency}
        suggestedBudget={lastMonth ? Math.ceil(lastMonth.netAmount) : undefined}
        onSave={save}
        onRemove={remove}
      />
    </Flex>
  );
}
