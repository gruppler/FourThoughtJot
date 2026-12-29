import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { byTest, listOnNode, login, node, stakeViaApi, unique } from '../helpers.js'
import { cleanEnv } from '../fixtures/process-utils.js'

/** Has Iris propose `thoughts` to `who`, as her chat does on a node with a review queue. */
const propose = (who, ...thoughts) => proposeWith([], who, ...thoughts)
function proposeWith (references, who, ...thoughts) {
  run({ REFERENCES: JSON.stringify(references) }, who, thoughts)
}
function run (env, who, thoughts) {
  const dir = resolve(process.env.RHIZOME_DIR || '../rhizome')
  execFileSync(join(dir, '.venv', 'bin', 'python'), [join(__dirname, '../fixtures/propose.py'), who, ...thoughts], {
    cwd: dir, env: { ...cleanEnv(process.env, node().home), ...env }, stdio: 'pipe'
  })
}

test('what Iris proposes to the review queue is edited, staked, and discarded in chat', async ({ page }) => {
  const account = await login(page)
  test.skip((await page.request.get(`${node().appUrl}/api/chat/stakes`)).status() === 404, 'needs Rhizome 0.1.8')
  const [kept, changed, dropped] = ['kept', 'changed', 'dropped'].map((name) => `The ${unique(name)} pond is full.`)
  propose(account.login, kept, changed, dropped)
  await page.goto(`${node().appUrl}/chat`)
  const proposal = (text) => byTest(page, 'proposal').filter({ hasText: text })
  await expect(byTest(page, 'proposal')).toHaveCount(3)

  await byTest(proposal(kept), 'proposal-stake').click()
  await expect(byTest(page, 'proposal')).toHaveCount(2)
  const editing = proposal(changed)
  await byTest(editing, 'proposal-edit').click()
  const better = `The ${unique('better')} pond is full.`
  const editor = byTest(page, 'proposal').filter({ has: byTest(page, 'proposal-editor') })
  await byTest(editor, 'proposal-input').fill(better)
  await byTest(editor, 'proposal-stake').click()
  await expect(byTest(page, 'proposal')).toHaveCount(1)
  if (process.env.JOT_E2E_SHOT) await page.screenshot({ path: process.env.JOT_E2E_SHOT })
  expect(await listOnNode(page, kept)).toHaveLength(1)
  expect(await listOnNode(page, better)).toHaveLength(1)
  expect(await listOnNode(page, changed)).toHaveLength(0)

  await byTest(page, 'proposals-discard-all').click()
  await expect(byTest(page, 'proposal')).toHaveCount(0)
  await expect(byTest(page, 'proposal-discarded')).toContainText('Stake discarded')
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/proposal-discarded.png` })
  await byTest(page, 'toast-undo').click()
  await expect(byTest(page, 'proposal')).toHaveCount(1)
  // Discarded again, a refresh before the offer ends still tells the node.
  await byTest(page, 'proposals-discard-all').click()
  await expect(byTest(page, 'proposal')).toHaveCount(0)
  await page.reload()
  await expect(byTest(page, 'composer')).toBeVisible()
  await expect(byTest(page, 'proposal')).toHaveCount(0)
  await expect.poll(async () => (await (await page.request.get(`${node().appUrl}/api/chat/stakes`)).json()).entries.length).toBe(0)
  expect(await listOnNode(page, dropped)).toHaveLength(0)
})

test('a proposal discarded on one device is gone from another once the page is left', async ({ page, browser }) => {
  const account = await login(page)
  const { features = [] } = await (await page.request.get(`${node().appUrl}/api/chat/runs`)).json()
  test.skip(!features.includes('stake_confirmation'), 'needs a Rhizome that asks before staking')
  const [dropped, kept] = ['dropped', 'kept'].map((name) => `The ${unique(name)} lake is calm.`)
  run({ CONFIRM: '1' }, account.login, [dropped, kept])
  const context = await browser.newContext()
  const phone = await context.newPage()
  await login(phone)
  for (const device of [page, phone]) {
    await device.goto(`${node().appUrl}/chat`)
    await expect(byTest(device, 'proposal')).toHaveCount(2)
  }
  const waiting = async () => (await (await page.request.get(`${node().appUrl}/api/chat/proposals`)).json()).proposals.map((p) => p.thought)
  await byTest(byTest(page, 'proposal').filter({ hasText: dropped }).first(), 'proposal-discard').click()
  await expect(byTest(page, 'proposal')).toHaveCount(1)
  expect(await waiting()).toEqual([dropped, kept])
  // Closed at once, well before the offer to undo ends.
  await page.close({ runBeforeUnload: false })
  const left = async () => (await (await phone.request.get(`${node().appUrl}/api/chat/proposals`)).json()).proposals.map((p) => p.thought)
  await expect.poll(left).toEqual([kept])
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(byTest(phone, 'proposal')).toHaveCount(1)
  await byTest(phone, 'proposal-discard').click()
  await phone.goto(`${node().appUrl}/`)
  await expect.poll(left).toEqual([])
  await context.close()
})

test('references are removed from a proposal before it is staked', async ({ page }) => {
  const account = await login(page)
  const queue = await page.request.get(`${node().appUrl}/api/chat/stakes`)
  test.skip(!queue.ok() || !(await queue.json()).reference_edits, 'needs a Rhizome that takes references from a proposal')
  const [kept, dropped, text] = ['kept', 'dropped', 'citing'].map((name) => `The ${unique(name)} source agrees.`)
  const ids = []
  for (const thought of [kept, dropped]) {
    await stakeViaApi(page, { thought })
    ids.push((await listOnNode(page, thought))[0].id)
  }
  proposeWith(ids, account.login, text)
  await page.goto(`${node().appUrl}/chat`)
  const proposal = byTest(page, 'proposal')
  await expect(byTest(proposal, 'proposal-reference')).toHaveCount(2)
  await expect(byTest(proposal, 'proposal-reference-remove')).toHaveCount(0)
  await byTest(proposal, 'proposal-edit').click()
  const row = byTest(proposal, 'proposal-reference').filter({ hasText: dropped })
  await byTest(row, 'proposal-reference-remove').click()
  await expect(byTest(proposal, 'proposal-reference')).toHaveCount(1)
  await expect(byTest(proposal, 'proposal-references-restore')).toHaveText('Put back 1 reference')
  if (process.env.JOT_E2E_SHOTS) await page.screenshot({ path: `${process.env.JOT_E2E_SHOTS}/proposal-references.png` })
  await byTest(proposal, 'proposal-stake').click()
  await expect(proposal).toHaveCount(0)
  expect((await listOnNode(page, text))[0].references.map(String)).toEqual([String(ids[0])])
})
