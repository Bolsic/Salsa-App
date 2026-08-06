import { expect, test } from '@playwright/test'

test('configures the library and enters practice with cached starter speech', async ({ page, request }) => {
  const sampleResponse = await request.get('/audio/clave.wav')
  const sampleAudio = await sampleResponse.body()
  await page.route('**/functions/v1/synthesize-figure', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      headers: { 'X-Speech-Audio-Type': 'audio/mpeg' },
      body: sampleAudio,
    })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Salsa Practice Caller' })).toBeVisible()
  await expect(page.getByText('6 of 6 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Sign in (optional)' }).click()
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Continue (?:as guest|without an account)/ }).click()
  await page.getByRole('button', { name: 'Metronome' }).click()
  await expect(page.getByRole('button', { name: 'Metronome' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Choose rueda figures' }).click()
  await page.getByRole('button', { name: 'Add figure' }).click()
  await expect(page.getByLabel('Short call (optional)')).toBeDisabled()
  await expect(page.getByLabel('Pronunciation language')).toBeDisabled()
  await expect(page.getByText(/Sign in to add or change a voice/)).toBeVisible()
  await page.getByLabel('Figure name').fill('Setenta')
  await page.getByLabel('Number of eight-counts (1–16)').fill('3')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Unchoose Setenta' })).toBeVisible()
  await expect(page.getByText('Cue only · sign in for voice')).toBeVisible()

  await page.getByRole('button', { name: 'Unchoose Guapea' }).click()
  await page.getByRole('button', { name: 'Presets' }).click()
  await page.getByRole('button', { name: 'Create preset' }).click()
  await page.getByLabel('Preset name').fill('Practice set')
  await page.getByRole('button', { name: 'Save' }).click()

  await page.getByRole('button', { name: 'Choose Guapea' }).click()
  await page.getByRole('button', { name: 'Presets' }).click()
  await page.getByRole('button', { name: 'Apply preset Practice set' }).click()
  await expect(page.getByRole('button', { name: 'Choose Guapea' })).toBeVisible()
  await page.getByRole('button', { name: 'Presets' }).click()
  await page.getByRole('button', { name: 'Edit preset Practice set' }).click()
  await page.getByRole('checkbox', { name: 'Enchufla', exact: true }).uncheck()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Choose Enchufla', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Preset: Practice set')).toBeVisible()
  await expect(page.getByText('5 of 7 selected')).toBeVisible()

  await page.getByRole('button', { name: 'Start practice' }).click()
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible()
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('heading', { name: 'Get ready' })).toBeVisible()
})

test('keeps Rueda and Solo figures and presets isolated', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Rueda', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('6 of 6 selected')).toBeVisible()

  await page.getByRole('button', { name: 'Solo', exact: true }).click()
  await expect(page.getByText('3 of 3 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Choose solo figures' }).click()
  await expect(page.getByRole('heading', { name: 'Solo figures' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unchoose Echo' })).toBeVisible()
  await page.getByRole('button', { name: 'Unchoose Echo' }).click()
  await page.getByRole('button', { name: 'Presets' }).click()
  await expect(page.getByRole('dialog', { name: 'Solo presets' })).toBeVisible()
  await page.getByRole('button', { name: 'Create preset' }).click()
  await page.getByLabel('Preset name').fill('Focused')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Presets' }).click()
  await page.getByRole('button', { name: 'Apply preset Focused' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('2 of 3 selected')).toBeVisible()
  await expect(page.getByText('Preset: Focused')).toBeVisible()

  await page.getByRole('button', { name: 'Rueda', exact: true }).click()
  await expect(page.getByText('6 of 6 selected')).toBeVisible()
  await expect(page.getByText('Preset: Focused')).not.toBeVisible()
  await page.getByRole('button', { name: 'Choose rueda figures' }).click()
  await expect(page.getByRole('button', { name: 'Unchoose Enchufla', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Echo/ })).toHaveCount(0)
})

test('scrolls a zoom-constrained figure editor without moving the page behind it', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 360 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Choose rueda figures' }).click()
  await page.getByRole('button', { name: 'Edit Enchufla', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Edit Rueda figure' })
  await expect(dialog).toBeVisible()
  const metrics = await dialog.evaluate((element) => ({
    clientHeight: element.clientHeight,
    overflowY: getComputedStyle(element).overflowY,
    scrollHeight: element.scrollHeight,
  }))
  expect(metrics.overflowY).toBe('auto')
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)

  const pageScroll = await page.evaluate(() => window.scrollY)
  if (browserName === 'webkit') {
    await dialog.evaluate((element) => { element.scrollTop = 600 })
  } else {
    await dialog.hover()
    await page.mouse.wheel(0, 600)
  }
  await expect.poll(() => dialog.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll)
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
