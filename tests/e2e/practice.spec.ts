import { expect, test } from '@playwright/test'

test('configures the library and enters practice', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Salsa Practice Caller' })).toBeVisible()
  await expect(page.getByText('6 of 6 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Sign in (optional)' }).click()
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
  await page.getByRole('button', { name: /Continue (?:as guest|without an account)/ }).click()
  await page.getByRole('button', { name: 'Metronome' }).click()
  await expect(page.getByRole('button', { name: 'Metronome' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'Add figure' }).click()
  await page.getByLabel('Figure name').fill('Setenta')
  await page.getByLabel('Number of eight-counts (1–16)').fill('3')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Setenta 3 eight-counts' })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()

  await page.getByRole('button', { name: 'Start practice' }).click()
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible()
})

test('keeps the app shell available after going offline', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright WebKit crashes internally when reloading an offline service-worker page.')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Salsa Practice Caller' })).toBeVisible()
  await page.waitForFunction(async () => Boolean(await navigator.serviceWorker?.ready))
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Salsa Practice Caller' })).toBeVisible()
})
