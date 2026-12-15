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
  ActionsBudget,
  ActionsBudgetInput,
} from '@internal/plugin-github-actions-budget-common';
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Flex,
  Text,
  TextAreaField,
  TextField,
} from '@backstage/ui';
import { useEffect, useState } from 'react';
import { formatMoney, parseAmount, parseThresholds } from '../shared/format';

export type BudgetDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  budget?: ActionsBudget;
  currency: string;
  /** Last month's spend, offered as a starting point for a new budget. */
  suggestedBudget?: number;
  onSave: (input: ActionsBudgetInput) => Promise<void>;
  onRemove: () => Promise<void>;
};

export function BudgetDialog(props: BudgetDialogProps) {
  const {
    isOpen,
    onClose,
    budget,
    currency,
    suggestedBudget,
    onSave,
    onRemove,
  } = props;

  const [amountText, setAmountText] = useState('');
  const [code, setCode] = useState('');
  const [thresholds, setThresholds] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const initial = budget?.monthlyBudget ?? suggestedBudget;
    setAmountText(initial !== undefined ? String(initial) : '');
    setCode(budget?.chargebackCode ?? '');
    setThresholds((budget?.alertThresholds ?? [50, 80, 100]).join(', '));
    setNotes(budget?.notes ?? '');
    setError(undefined);
    setConfirmRemove(false);
  }, [isOpen, budget, suggestedBudget]);

  const parsedThresholds = parseThresholds(thresholds);
  const amount = parseAmount(amountText);
  const amountValid = amount !== undefined;
  const canSave = amountValid && parsedThresholds !== undefined && !busy;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(() =>
      onSave({
        monthlyBudget: amount!,
        alertThresholds: parsedThresholds,
        chargebackCode: code.trim() || undefined,
        notes: notes.trim() || undefined,
      }),
    );

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={open => {
        if (!open && !busy) {
          onClose();
        }
      }}
      width={520}
    >
      <DialogHeader>
        {budget ? 'Change Actions budget' : 'Set an Actions budget'}
      </DialogHeader>
      <DialogBody>
        <Flex direction="column" gap="4">
          <Text variant="body-medium" color="secondary">
            The budget is a monthly limit for GitHub Actions spend across this
            entity's repositories. Spend is charged back to the code you give
            here.
          </Text>
          <TextField
            label="Monthly budget"
            isRequired
            inputMode="decimal"
            value={amountText}
            onChange={setAmountText}
            isInvalid={amountText.trim() !== '' && !amountValid}
            description={
              amountValid
                ? `${formatMoney(amount!, currency)} per month${
                    !budget && suggestedBudget !== undefined
                      ? `, prefilled with last month's spend`
                      : ''
                  }.`
                : `Enter an amount in ${currency}, such as 1500 or 1,500.50.`
            }
          />
          <TextField
            label="Chargeback code"
            value={code}
            onChange={setCode}
            maxLength={100}
            placeholder="e.g. PRJ-1234 or cost center"
            description="The project, cost center or GL code that this spend is charged to."
          />
          <TextField
            label="Alert at (% of budget)"
            value={thresholds}
            onChange={setThresholds}
            description={
              parsedThresholds === undefined
                ? 'Use whole numbers separated by commas, such as 50, 80, 100.'
                : 'Owners are notified once per month as spend crosses each of these.'
            }
            isInvalid={parsedThresholds === undefined}
          />
          <TextAreaField
            label="Notes"
            value={notes}
            onChange={setNotes}
            maxLength={2000}
            placeholder="Why this amount, who approved it, ..."
          />
          {error && <Alert status="danger" icon title={error} />}
          {confirmRemove && (
            <Alert
              status="warning"
              icon
              title="Remove this budget?"
              description="Spend will no longer be tracked against a limit, and it will not appear in chargeback reports from this month on."
            />
          )}
        </Flex>
      </DialogBody>
      <DialogFooter>
        {budget &&
          (confirmRemove ? (
            <Button
              variant="primary"
              destructive
              isDisabled={busy}
              onPress={() => run(onRemove)}
            >
              Yes, remove budget
            </Button>
          ) : (
            <Button
              variant="tertiary"
              destructive
              isDisabled={busy}
              onPress={() => setConfirmRemove(true)}
            >
              Remove budget
            </Button>
          ))}
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>
          Cancel
        </Button>
        <Button variant="primary" isDisabled={!canSave} onPress={save}>
          Save budget
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
