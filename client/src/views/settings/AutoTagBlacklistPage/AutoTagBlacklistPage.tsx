import './AutoTagBlacklistPage.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'react-toastify';

import type {
  AutoTagBlacklistEntryDto,
  UpsertAutoTagBlacklistEntryDto,
} from '../../../generated/api/types.gen';

import {
  CONDITION_OPERATOR_OPTIONS,
  CONDITION_VARIABLE_GROUPS,
  conditionOperatorLabel,
  conditionVariableLabel,
} from '../../../components/AutoTagCondition/conditionLabels';
import Button, { ButtonVariant } from '../../../components/Button/Button';
import { PageHeader } from '../../../components/PageHeader/PageHeader';
import {
  autoTagBlacklistControllerCreateMutation,
  autoTagBlacklistControllerFindAllOptions,
  autoTagBlacklistControllerFindAllQueryKey,
  autoTagBlacklistControllerRemoveMutation,
  autoTagBlacklistControllerUpdateMutation,
} from '../../../generated/api/@tanstack/react-query.gen';
import { checkRegex } from '../../../helpers/check-regex';
import { ConditionOperator, ConditionVariable } from '../../../types/types';

type BlacklistOperator = AutoTagBlacklistEntryDto['operator'];

/** The api rejects the negated operators: they would blacklist nearly every suggestion. */
const BLACKLIST_OPERATORS: ConditionOperator[] = [
  ConditionOperator.isExact,
  ConditionOperator.contains,
  ConditionOperator.matchesRegex,
];
const OPERATOR_OPTIONS = CONDITION_OPERATOR_OPTIONS.filter((option) =>
  BLACKLIST_OPERATORS.includes(option.value)
);

const NEW_ENTRY: UpsertAutoTagBlacklistEntryDto = {
  variable: ConditionVariable.anyVariable,
  operator: ConditionOperator.isExact,
  value: '',
};

interface EntryFormProps {
  label: string;
  initialEntry: UpsertAutoTagBlacklistEntryDto;
  submitLabel: string;
  /** Resolves to whether the entry was saved. */
  onSubmit: (entry: UpsertAutoTagBlacklistEntryDto) => Promise<boolean>;
  onCancel?: () => void;
}

/** One row of inputs, used both for adding an entry and for editing one in place. */
function EntryForm({ label, initialEntry, submitLabel, onSubmit, onCancel }: EntryFormProps) {
  const [entry, setEntry] = useState(initialEntry);
  const [isSaving, setIsSaving] = useState(false);
  const regexCheck =
    entry.operator === ConditionOperator.matchesRegex ? checkRegex(entry.value) : null;
  const canSubmit = !!entry.value.trim() && regexCheck?.valid !== false && !isSaving;

  const handleSubmit = async (evt: React.FormEvent) => {
    evt.preventDefault();
    if (!canSubmit) return;
    setIsSaving(true);
    const isSaved = await onSubmit(entry);
    setIsSaving(false);
    // The field and operator are kept, so several similar entries can be added in a row.
    if (isSaved) setEntry((current) => ({ ...current, value: '' }));
  };

  return (
    <form
      aria-label={label}
      className="p-auto-tag-blacklist__row p-auto-tag-blacklist__grid"
      onSubmit={handleSubmit}
    >
      <select
        className="c-input"
        aria-label="Field"
        value={entry.variable}
        onChange={(evt) => setEntry({ ...entry, variable: evt.target.value })}
      >
        {CONDITION_VARIABLE_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <select
        className="c-input"
        aria-label="Condition"
        value={entry.operator}
        onChange={(evt) => setEntry({ ...entry, operator: evt.target.value as BlacklistOperator })}
      >
        {OPERATOR_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <div className="min-w-0">
        <input
          className={'c-input' + (regexCheck?.valid === false ? ' c-input--invalid' : '')}
          aria-label="Value"
          aria-invalid={regexCheck?.valid === false}
          placeholder="Text to blacklist"
          autoFocus={!!onCancel}
          value={entry.value}
          onChange={(evt) => setEntry({ ...entry, value: evt.target.value })}
          onKeyDown={(evt) => {
            if (evt.key === 'Escape') onCancel?.();
          }}
        />
        {regexCheck?.valid === false && (
          <span role="status" className="c-regex-status c-regex-status--invalid">
            {regexCheck.message}
          </span>
        )}
      </div>
      <div className="p-auto-tag-blacklist__actions">
        {onCancel && (
          <Button variant={ButtonVariant.Secondary} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant={ButtonVariant.Primary} disabled={!canSubmit}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function AutoTagBlacklistPage() {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);

  const {
    data: entries,
    isPending,
    isError,
  } = useQuery({ ...autoTagBlacklistControllerFindAllOptions() });
  const { mutateAsync: createEntry } = useMutation({
    ...autoTagBlacklistControllerCreateMutation(),
  });
  const { mutateAsync: updateEntry } = useMutation({
    ...autoTagBlacklistControllerUpdateMutation(),
  });
  const { mutateAsync: removeEntry } = useMutation({
    ...autoTagBlacklistControllerRemoveMutation(),
  });

  /** Runs a change, refreshes the list and reports the outcome. */
  const saveChange = async (
    change: () => Promise<unknown>,
    successMessage: string
  ): Promise<boolean> => {
    try {
      await change();
      await queryClient.invalidateQueries({
        queryKey: autoTagBlacklistControllerFindAllQueryKey(),
      });
      toast(successMessage, { type: 'success' });
      return true;
    } catch (err: any) {
      toast(err?.message ?? 'Failed to save the blacklist', { type: 'error' });
      return false;
    }
  };

  const isDuplicate = (entry: UpsertAutoTagBlacklistEntryDto, ownId?: string): boolean => {
    const duplicate = entries?.some(
      (other) =>
        other.id !== ownId &&
        other.variable === entry.variable &&
        other.operator === entry.operator &&
        other.value === entry.value
    );
    if (duplicate) toast('This entry is already on the blacklist', { type: 'warning' });
    return !!duplicate;
  };

  const handleCreate = async (entry: UpsertAutoTagBlacklistEntryDto) =>
    !isDuplicate(entry) &&
    (await saveChange(() => createEntry({ body: entry }), 'Blacklist entry added'));

  const handleUpdate = async (id: string, entry: UpsertAutoTagBlacklistEntryDto) => {
    if (isDuplicate(entry, id)) return false;
    const isSaved = await saveChange(
      () => updateEntry({ path: { id }, body: entry }),
      'Blacklist entry updated'
    );
    if (isSaved) setEditingId(null);
    return isSaved;
  };

  const handleDelete = (id: string) =>
    saveChange(() => removeEntry({ path: { id } }), 'Blacklist entry deleted');

  return (
    <div>
      <PageHeader
        title="Auto tag blacklist"
        description="Entries on this list are left out of the suggested conditions when you create an auto tag rule from an event. Rules you already have are not affected."
      />

      <div className="px-6 mt-4 max-w-4xl">
        <div className="p-auto-tag-blacklist__list">
          <div className="p-auto-tag-blacklist__header p-auto-tag-blacklist__grid">
            <span>Field</span>
            <span>Condition</span>
            <span>Value</span>
            <span />
          </div>

          <EntryForm
            label="Add blacklist entry"
            initialEntry={NEW_ENTRY}
            submitLabel="Add"
            onSubmit={handleCreate}
          />

          {entries?.map((entry) =>
            entry.id === editingId ? (
              <EntryForm
                key={entry.id}
                label="Edit blacklist entry"
                initialEntry={entry}
                submitLabel="Save"
                onSubmit={({ variable, operator, value }) =>
                  handleUpdate(entry.id, { variable, operator, value })
                }
                onCancel={() => setEditingId(null)}
              />
            ) : (
              <div
                key={entry.id}
                role="group"
                aria-label={`Blacklist entry ${entry.value}`}
                className="p-auto-tag-blacklist__row p-auto-tag-blacklist__grid"
              >
                <span>{conditionVariableLabel(entry.variable as ConditionVariable)}</span>
                <span>{conditionOperatorLabel(entry.operator as ConditionOperator)}</span>
                <span className="p-auto-tag-blacklist__value">{entry.value}</span>
                <div className="p-auto-tag-blacklist__actions">
                  <button
                    type="button"
                    className="p-auto-tag-blacklist__icon-button"
                    title="Edit entry"
                    aria-label="Edit entry"
                    onClick={() => setEditingId(entry.id)}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    className="p-auto-tag-blacklist__icon-button p-auto-tag-blacklist__icon-button--danger"
                    title="Delete entry"
                    aria-label="Delete entry"
                    onClick={() => handleDelete(entry.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            )
          )}

          {!entries?.length && !isPending && (
            <div className="p-auto-tag-blacklist__empty">
              {isError
                ? 'The blacklist could not be loaded.'
                : 'Nothing is blacklisted yet. Add an entry here, or use the ⋯ menu next to a condition while creating a rule.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
