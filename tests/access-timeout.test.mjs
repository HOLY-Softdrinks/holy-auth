import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { loadSource } from './helpers.mjs'

mock.module(new URL('../src/hub-session.ts', import.meta.url).href, {
  exports: {
    getHubSessionResult: async () => ({
      status: 'active',
      user: { id: 'test-user', email: null, fullName: null, accessToken: 'test-token' },
    }),
  },
})

const { checkAppAccess } = await loadSource('require-app-access')

// Why: a Portal that never answers must produce a retryable error instead of hanging (PLT-33).
test('an unanswered Portal access check times out with error/503', async (t) => {
  const nativeTimeout = AbortSignal.timeout.bind(AbortSignal)
  const timeoutCalls = []
  t.mock.method(AbortSignal, 'timeout', (milliseconds) => {
    timeoutCalls.push(milliseconds)
    return nativeTimeout(5)
  })

  let fetchSignal
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
    fetchSignal = signal
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))

  let watchdog
  const deadline = new Promise((_resolve, reject) => {
    watchdog = setTimeout(() => reject(new Error('access check did not finish')), 250)
  })
  t.after(() => clearTimeout(watchdog))

  assert.deepEqual(await Promise.race([checkAppAccess(), deadline]), { status: 'error', code: 503 })
  assert.deepEqual(timeoutCalls, [5000])
  assert.equal(fetchSignal.aborted, true)
})
