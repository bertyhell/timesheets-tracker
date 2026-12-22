import { test, expect, type Page } from '@playwright/test';

import { uniqueName } from '../utils/unique-name';

function blacklistRow(page: Page, value: string) {
  return page.getByRole('group', { name: `Blacklist entry ${value}`, exact: true });
}

async function openRuleModal(page: Page, conditions: { variable: string; value: string }[]) {
  await page.goto(
    '/manage/auto-tag-rules/create?' +
      new URLSearchParams({ conditions: JSON.stringify(conditions) })
  );
  const modal = page.locator('.c-edit-auto-tag-modal');
  await expect(modal).toBeVisible();
  return modal;
}

function conditionValues(page: Page) {
  return page
    .locator('.c-auto-tag-condition__value')
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value).filter(Boolean)
    );
}

test.describe('Auto tag blacklist', () => {
  test('create, update and delete an entry on the settings page', async ({ page }, testInfo) => {
    const value = uniqueName('e2e-blacklist', testInfo);
    await page.goto('/settings/auto-tag-blacklist');

    const addForm = page.getByRole('form', { name: 'Add blacklist entry' });
    await expect(addForm.getByRole('button', { name: 'Add' })).toBeDisabled();
    await addForm.getByLabel('Field').selectOption({ label: 'Window title' });
    await addForm.getByLabel('Value').fill(value);
    await addForm.getByRole('button', { name: 'Add' }).click();
    await expect(blacklistRow(page, value)).toContainText('Window title');
    await expect(blacklistRow(page, value)).toContainText('is exactly');

    await blacklistRow(page, value).getByRole('button', { name: 'Edit entry' }).click();
    const editForm = page.getByRole('form', { name: 'Edit blacklist entry' });
    await editForm.getByLabel('Condition').selectOption({ label: 'matches regex' });
    await editForm.getByLabel('Value').fill('(');
    await expect(editForm.getByRole('button', { name: 'Save' })).toBeDisabled();
    await editForm.getByLabel('Value').fill(`^${value}`);
    await editForm.getByRole('button', { name: 'Save' }).click();
    await expect(blacklistRow(page, `^${value}`)).toContainText('matches regex');

    await page.reload();
    await blacklistRow(page, `^${value}`).getByRole('button', { name: 'Delete entry' }).click();
    await expect(blacklistRow(page, `^${value}`)).toHaveCount(0);
  });

  test('blacklisting a suggested condition keeps it out of the next rule', async ({
    page,
  }, testInfo) => {
    const app = uniqueName('e2e-app', testInfo);
    const suggestions = [
      { variable: 'programName', value: app },
      { variable: 'windowTitle', value: `${app} window` },
    ];
    const modal = await openRuleModal(page, suggestions);
    await expect.poll(() => conditionValues(page)).toEqual([app, `${app} window`]);

    // Escape closes the menu but leaves the modal, and everything filled in, alone.
    const firstRow = modal.locator('.c-auto-tag-condition').first();
    await firstRow.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Blacklist entry' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem')).toHaveCount(0);
    await expect(modal).toBeVisible();

    await firstRow.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Blacklist entry' }).click();
    // Only this entry goes: the window title contains the same text but is a different entry.
    await expect.poll(() => conditionValues(page)).toEqual([`${app} window`]);
    await expect(modal).toBeVisible();

    await openRuleModal(page, suggestions);
    await expect.poll(() => conditionValues(page)).toEqual([`${app} window`]);
    await expect(modal.getByText('1 hidden by the blacklist')).toBeVisible();

    // Taking it off the blacklist brings the suggestion back.
    await page.goto('/settings/auto-tag-blacklist');
    await blacklistRow(page, app).getByRole('button', { name: 'Delete entry' }).click();
    await expect(blacklistRow(page, app)).toHaveCount(0);
    await openRuleModal(page, suggestions);
    await expect.poll(() => conditionValues(page)).toEqual([app, `${app} window`]);
  });
});
