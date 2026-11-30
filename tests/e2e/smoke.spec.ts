import { expect, test } from './fixtures';

test('shows the setup screen when no board folder is configured', async ({ mainWindow }) => {
  await expect(mainWindow.getByRole('heading', { name: 'Choose your board folder' })).toBeVisible();
  await expect(mainWindow.getByRole('button', { name: 'Choose folder…' })).toBeVisible();
});
