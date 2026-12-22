import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { byTest, listOnNode, login, node, unique } from '../helpers.js'
import { cleanEnv } from '../fixtures/process-utils.js'

/** Has Iris propose `thoughts` to `who`, as her chat does on a node with a review queue. */
function propose (who, ...thoughts) {
  const dir = resolve(process.env.RHIZOME_DIR || '../rhizome')
  execFileSync(join(dir, '.venv', 'bin', 'python'), [join(__dirname, '../fixtures/propose.py'), who, ...thoughts], {
    cwd: dir, env: cleanEnv(process.env, node().home), stdio: 'pipe'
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
  await byTest(page, 'discard-all-confirm').click()
  await expect(byTest(page, 'proposal')).toHaveCount(0)
  await page.reload()
  await expect(byTest(page, 'composer')).toBeVisible()
  await expect(byTest(page, 'proposal')).toHaveCount(0)
  expect(await listOnNode(page, dropped)).toHaveLength(0)
})
