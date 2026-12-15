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

import { useApi } from '@backstage/frontend-plugin-api';
import { EntityRefLink } from '@backstage/plugin-catalog-react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  Cell,
  Column,
  Container,
  Flex,
  Grid,
  Header,
  Row,
  Select,
  Skeleton,
  TableBody,
  TableHeader,
  TableRoot,
  Text,
} from '@backstage/ui';
import {
  listBillingPeriods,
  toBillingPeriod,
} from '@internal/plugin-github-actions-budget-common';
import { RiDownload2Line } from '@remixicon/react';
import { useState } from 'react';
import useAsync from 'react-use/esm/useAsync';
import { actionsBudgetApiRef } from '../../api/ActionsBudgetApi';
import { BudgetStatusBadge } from '../shared/BudgetStatusBadge';
import {
  formatDateTime,
  formatMoney,
  formatPercent,
  formatPeriod,
} from '../shared/format';
import styles from './ChargebackPage.module.css';

/**
 * Organization-wide chargeback report: what each budgeted team or component
 * spent on GitHub Actions in a month, and the code it is charged back to.
 */
export function ChargebackPage() {
  const api = useApi(actionsBudgetApiRef);
  const periods = listBillingPeriods(toBillingPeriod(new Date()), 13).reverse();
  const [period, setPeriod] = useState(periods[0]);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | undefined>();

  const {
    value: report,
    loading,
    error,
  } = useAsync(() => api.getChargebackReport(period), [api, period]);

  const download = async () => {
    setDownloading(true);
    setDownloadError(undefined);
    try {
      const blob = await api.downloadChargebackCsv(period);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `github-actions-chargeback-${period}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError((e as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  const currency = report?.currency ?? 'USD';

  return (
    <>
      <Header title="GitHub Actions chargeback" />
      <Container my="4">
        <Flex direction="column" gap="4">
          <Flex justify="between" align="end" gap="4">
            <Flex direction="column" gap="1">
              <Text variant="body-medium" color="secondary">
                Actions spend of every team and component with a budget, against
                the budget and chargeback code that applied that month.
              </Text>
            </Flex>
            <Flex align="end" gap="2" className={styles.controls}>
              <Select
                label="Month"
                className={styles.periodSelect}
                options={periods.map(p => ({ id: p, label: formatPeriod(p) }))}
                value={period}
                onChange={value => value && setPeriod(String(value))}
              />
              <Button
                variant="secondary"
                iconStart={<RiDownload2Line />}
                onPress={download}
                loading={downloading}
                isDisabled={!report?.rows.length}
              >
                Download CSV
              </Button>
            </Flex>
          </Flex>

          {downloadError && (
            <Alert status="danger" icon title={downloadError} />
          )}

          {loading && <Skeleton height={240} />}
          {error && (
            <Alert
              status="danger"
              icon
              title="Could not load the chargeback report"
              description={
                /403|not allowed/i.test(error.message)
                  ? 'Reading the chargeback report needs the github-actions-budget.chargeback.read permission.'
                  : error.message
              }
            />
          )}

          {report && !loading && (
            <>
              <Grid.Root columns={{ initial: '1', sm: '3' }} gap="4">
                <Card>
                  <CardBody>
                    <Text variant="body-small" color="secondary">
                      Spent in {formatPeriod(report.period)}
                    </Text>
                    <Text as="div" variant="title-large">
                      {formatMoney(report.totals.netAmount, currency)}
                    </Text>
                  </CardBody>
                </Card>
                <Card>
                  <CardBody>
                    <Text variant="body-small" color="secondary">
                      Total of budgets
                    </Text>
                    <Text as="div" variant="title-large">
                      {formatMoney(report.totals.monthlyBudget, currency)}
                    </Text>
                  </CardBody>
                </Card>
                <Card>
                  <CardBody>
                    <Text variant="body-small" color="secondary">
                      Over budget, all teams
                    </Text>
                    <Text as="div" variant="title-large">
                      {formatMoney(report.totals.overage, currency)}
                    </Text>
                  </CardBody>
                </Card>
              </Grid.Root>

              <Card>
                <CardBody>
                  {report.rows.length === 0 ? (
                    <Text variant="body-medium" color="secondary">
                      No team or component had a budget in{' '}
                      {formatPeriod(report.period)}.
                    </Text>
                  ) : (
                    <TableRoot aria-label="Chargeback by entity">
                      <TableHeader>
                        <Column isRowHeader>Team or component</Column>
                        <Column>Chargeback code</Column>
                        <Column>Budget</Column>
                        <Column>Spent</Column>
                        <Column>Of budget</Column>
                        <Column>Over budget</Column>
                        <Column>Status</Column>
                      </TableHeader>
                      <TableBody>
                        {report.rows.map(row => (
                          <Row key={row.entityRef} id={row.entityRef}>
                            <Cell>
                              <EntityRefLink entityRef={row.entityRef} />
                            </Cell>
                            <Cell>{row.chargebackCode ?? '–'}</Cell>
                            <Cell>
                              <Text
                                as="span"
                                variant="body-medium"
                                className={styles.numeric}
                              >
                                {formatMoney(row.monthlyBudget, currency)}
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
                                {formatPercent(row.percentUsed)}
                              </Text>
                            </Cell>
                            <Cell>
                              <Text
                                as="span"
                                variant="body-medium"
                                className={styles.numeric}
                              >
                                {row.overage > 0
                                  ? formatMoney(row.overage, currency)
                                  : '–'}
                              </Text>
                            </Cell>
                            <Cell>
                              <BudgetStatusBadge status={row.status} />
                            </Cell>
                          </Row>
                        ))}
                      </TableBody>
                    </TableRoot>
                  )}
                </CardBody>
              </Card>
              <Text variant="body-x-small" color="secondary">
                {report.lastIngestedAt
                  ? `Usage as of ${formatDateTime(report.lastIngestedAt)}.`
                  : 'Usage has not been ingested yet.'}{' '}
                Amounts are billed amounts, after GitHub's included minutes.
              </Text>
            </>
          )}
        </Flex>
      </Container>
    </>
  );
}
