import { expect, launchMboard, test } from './fixtures';

test.use({
  board: {
    tasks: [
      { title: 'Write brief', status: 'To do', order: 1 },
      { title: 'Draft agenda', status: 'In progress', order: 1 },
      { title: 'Send invites', status: 'Done', order: 1 },
    ],
  },
});

test('remembers the single column view and the column shown after a relaunch', async ({ userDataDir }) => {
  const first = await launchMboard(userDataDir);
  try {
    const page = await first.firstWindow();
    await page.getByRole('button', { name: 'Show one column' }).click();
    await page.getByRole('tab', { name: /^Done / }).click();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Done']);
  } finally {
    await first.close();
  }

  const relaunched = await launchMboard(userDataDir);
  try {
    const window = await relaunched.firstWindow();
    await expect(window.getByRole('heading', { level: 2 })).toHaveText(['Done']);
    await expect(window.getByRole('article', { name: 'Send invites' })).toBeVisible();
    await expect(window.getByRole('button', { name: 'Show all columns' })).toBeVisible();
  } finally {
    await relaunched.close();
  }
});
