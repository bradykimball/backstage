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

import { MonthlyActionsUsage } from '@internal/plugin-github-actions-budget-common';
import { RiErrorWarningLine } from '@remixicon/react';
import { Text } from '@backstage/ui';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatMoney, formatPercent, formatPeriod } from '../shared/format';
import shared from '../shared/shared.module.css';
import styles from './SpendHistoryChart.module.css';

const HEIGHT = 240;
const MARGIN = { top: 28, right: 96, bottom: 28, left: 56 };
const MAX_BAR_WIDTH = 36;
const BAR_RADIUS = 4;

/**
 * Picks a y-axis scale with at most `maxTicks` intervals whose step is a
 * round number (1, 2, 2.5 or 5 times a power of ten), e.g. 250 gives ticks
 * every 100 up to 300.
 */
export function niceScale(
  value: number,
  maxTicks = 4,
): { max: number; step: number } {
  if (!(value > 0)) {
    return { max: 1, step: 0.25 };
  }
  const raw = value / maxTicks;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map(m => m * magnitude).find(s => s >= raw) ??
    10 * magnitude;
  // Round away floating point noise such as 0.30000000000000004
  const max = Number((Math.ceil(value / step - 1e-9) * step).toPrecision(12));
  return { max, step };
}

/** A bar path whose top corners are rounded and bottom sits square on the baseline. */
function barPath(x: number, y: number, width: number, height: number): string {
  if (height <= 0) {
    return '';
  }
  const r = Math.min(BAR_RADIUS, width / 2, height);
  return [
    `M${x},${y + height}`,
    `V${y + r}`,
    `Q${x},${y} ${x + r},${y}`,
    `H${x + width - r}`,
    `Q${x + width},${y} ${x + width},${y + r}`,
    `V${y + height}`,
    'Z',
  ].join(' ');
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return undefined;
    }
    setWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(entries => {
      setWidth(entries[0].contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export type SpendHistoryChartProps = {
  history: MonthlyActionsUsage[];
  currency: string;
  /** The current period's forecast, drawn as an outline above its bar. */
  forecastAmount?: number;
};

/**
 * Monthly Actions spend as bars, with the budget in effect each month as a
 * stepped reference line. One series, so no legend: the budget line is
 * labelled directly, a small key names the two dashed marks, and the history
 * table below is the accessible view of the same numbers.
 */
export function SpendHistoryChart(props: SpendHistoryChartProps) {
  const { history, currency, forecastAmount } = props;
  const [containerRef, width] = useElementWidth<HTMLDivElement>();
  const [hovered, setHovered] = useState<number | undefined>();

  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const lastIndex = history.length - 1;

  const scale = useMemo(
    () =>
      niceScale(
        Math.max(
          ...history.map(h => h.netAmount),
          ...history.map(h => h.budget ?? 0),
          forecastAmount ?? 0,
        ),
      ),
    [history, forecastAmount],
  );
  const yMax = scale.max;
  const y = (value: number) => MARGIN.top + plotHeight * (1 - value / yMax);
  const band = history.length ? plotWidth / history.length : 0;
  const barWidth = Math.min(MAX_BAR_WIDTH, band * 0.6);
  const barX = (i: number) => MARGIN.left + band * i + (band - barWidth) / 2;
  const ticks = Array.from(
    { length: Math.round(yMax / scale.step) + 1 },
    (_, i) => Number((i * scale.step).toPrecision(12)),
  );

  // The budget as a stepped line: one level per run of equal budgets
  const budgetSegments: { from: number; to: number; value: number }[] = [];
  history.forEach((h, i) => {
    if (h.budget === undefined) {
      return;
    }
    const last = budgetSegments[budgetSegments.length - 1];
    if (last && last.value === h.budget && last.to === i) {
      last.to = i + 1;
    } else {
      budgetSegments.push({ from: i, to: i + 1, value: h.budget });
    }
  });
  const currentBudget = history[lastIndex]?.budget;
  const showForecast =
    forecastAmount !== undefined &&
    lastIndex >= 0 &&
    forecastAmount > history[lastIndex].netAmount;

  const hoveredItem = hovered !== undefined ? history[hovered] : undefined;
  const tooltipLeft =
    hovered !== undefined
      ? Math.min(
          Math.max(barX(hovered) + barWidth / 2, 90),
          Math.max(90, width - 90),
        )
      : 0;

  return (
    <div
      ref={containerRef}
      className={`${shared.vizRoot} ${styles.root}`}
      onMouseLeave={() => setHovered(undefined)}
    >
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Monthly GitHub Actions spend for the last ${history.length} months. The table below lists the same values.`}
        >
          {ticks.map(tick => (
            <g key={tick}>
              <line
                className={styles.grid}
                x1={MARGIN.left}
                x2={MARGIN.left + plotWidth}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text
                className={styles.axisLabel}
                x={MARGIN.left - 8}
                y={y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {formatMoney(tick, currency, { compact: true })}
              </text>
            </g>
          ))}

          {history.map((h, i) => {
            const isCurrent = i === lastIndex;
            const top = y(h.netAmount);
            return (
              <g key={h.period}>
                <path
                  className={`${styles.bar} ${
                    hovered !== undefined && hovered !== i ? styles.dimmed : ''
                  }`}
                  d={barPath(barX(i), top, barWidth, y(0) - top)}
                />
                {isCurrent && showForecast && (
                  <rect
                    className={styles.forecast}
                    x={barX(i) + 1}
                    y={y(forecastAmount!)}
                    width={Math.max(0, barWidth - 2)}
                    height={Math.max(0, top - y(forecastAmount!))}
                    rx={BAR_RADIUS}
                  />
                )}
                <text
                  className={styles.axisLabel}
                  x={barX(i) + barWidth / 2}
                  y={HEIGHT - MARGIN.bottom + 18}
                  textAnchor="middle"
                >
                  {formatPeriod(h.period, 'short')}
                </text>
              </g>
            );
          })}

          {budgetSegments.map(segment => (
            <line
              key={`${segment.from}-${segment.value}`}
              className={styles.budgetLine}
              x1={MARGIN.left + band * segment.from}
              x2={MARGIN.left + band * segment.to}
              y1={y(segment.value)}
              y2={y(segment.value)}
            />
          ))}
          {currentBudget !== undefined && (
            <text
              className={styles.directLabel}
              x={MARGIN.left + plotWidth + 8}
              y={y(currentBudget)}
              dominantBaseline="middle"
            >
              Budget {formatMoney(currentBudget, currency, { compact: true })}
            </text>
          )}

          <line
            className={styles.baseline}
            x1={MARGIN.left}
            x2={MARGIN.left + plotWidth}
            y1={y(0)}
            y2={y(0)}
          />

          {/* Hit targets: the whole column, wider than the bar */}
          {history.map((h, i) => (
            <rect
              key={`hit-${h.period}`}
              data-testid={`spend-bar-${h.period}`}
              className={styles.hitTarget}
              x={MARGIN.left + band * i}
              y={MARGIN.top}
              width={band}
              height={plotHeight}
              onMouseEnter={() => setHovered(i)}
              onMouseMove={() => setHovered(i)}
            />
          ))}
        </svg>
      )}

      {(showForecast || budgetSegments.length > 0) && (
        <div className={styles.key}>
          {showForecast && (
            <div className={styles.keyItem}>
              <svg width="14" height="14" aria-hidden>
                <rect
                  className={styles.forecast}
                  x="1"
                  y="1"
                  width="12"
                  height="12"
                  rx="3"
                />
              </svg>
              <Text as="span" variant="body-small" color="secondary">
                Forecast for this month
              </Text>
            </div>
          )}
          {budgetSegments.length > 0 && (
            <div className={styles.keyItem}>
              <svg width="20" height="14" aria-hidden>
                <line
                  className={styles.budgetLine}
                  x1="0"
                  x2="20"
                  y1="7"
                  y2="7"
                />
              </svg>
              <Text as="span" variant="body-small" color="secondary">
                Budget in effect each month
              </Text>
            </div>
          )}
        </div>
      )}

      {hoveredItem && (
        <div
          className={styles.tooltip}
          style={{ left: tooltipLeft }}
          role="status"
        >
          <div className={styles.tooltipTitle}>
            {formatPeriod(hoveredItem.period)}
          </div>
          <div className={styles.tooltipRow}>
            <Text as="span" variant="body-small" color="secondary">
              Spent
            </Text>
            <Text as="span" variant="body-small">
              {formatMoney(hoveredItem.netAmount, currency)}
            </Text>
          </div>
          {hoveredItem.grossAmount !== hoveredItem.netAmount && (
            <div className={styles.tooltipRow}>
              <Text as="span" variant="body-small" color="secondary">
                Before discounts
              </Text>
              <Text as="span" variant="body-small">
                {formatMoney(hoveredItem.grossAmount, currency)}
              </Text>
            </div>
          )}
          {hovered === lastIndex && forecastAmount !== undefined && (
            <div className={styles.tooltipRow}>
              <Text as="span" variant="body-small" color="secondary">
                Forecast
              </Text>
              <Text as="span" variant="body-small">
                {formatMoney(forecastAmount, currency)}
              </Text>
            </div>
          )}
          {hoveredItem.budget !== undefined ? (
            <>
              <div className={styles.tooltipRow}>
                <Text as="span" variant="body-small" color="secondary">
                  Budget
                </Text>
                <Text as="span" variant="body-small">
                  {formatMoney(hoveredItem.budget, currency)}
                </Text>
              </div>
              {hoveredItem.budget > 0 && (
                <div className={styles.tooltipRow}>
                  <Text as="span" variant="body-small" color="secondary">
                    Of budget
                  </Text>
                  <Text as="span" variant="body-small">
                    {formatPercent(
                      (hoveredItem.netAmount / hoveredItem.budget) * 100,
                    )}
                  </Text>
                </div>
              )}
              {hoveredItem.netAmount > hoveredItem.budget && (
                <div className={styles.tooltipOver}>
                  <RiErrorWarningLine size={14} aria-hidden />
                  Over budget by{' '}
                  {formatMoney(
                    hoveredItem.netAmount - hoveredItem.budget,
                    currency,
                  )}
                </div>
              )}
            </>
          ) : (
            <div className={styles.tooltipRow}>
              <Text as="span" variant="body-small" color="secondary">
                Budget
              </Text>
              <Text as="span" variant="body-small">
                None
              </Text>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
