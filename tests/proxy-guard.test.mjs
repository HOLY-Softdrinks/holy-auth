import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server.js'
import { boundary, loadSource } from './helpers.mjs'

const { createHubProxyGuard } = await loadSource('proxy-guard')
const originalChildSession = process.env.HOLY_AUTH_CHILD_SESSION

afterEach(() => {
  if (originalChildSession === undefined) delete process.env.HOLY_AUTH_CHILD_SESSION
  else process.env.HOLY_AUTH_CHILD_SESSION = originalChildSession
})

// Why: both guard modes must apply the same public-path boundaries (PLT-27).
for (const mode of ['child session', 'kill switch']) {
  const cases = [
    { name: 'root matches exactly', publicPaths: ['/'], pathname: '/', isPublic: true },
    { name: 'root excludes other paths', publicPaths: ['/'], pathname: '/p', isPublic: false },
    { name: 'entry matches itself', publicPaths: ['/p'], pathname: '/p', isPublic: true },
    { name: 'entry matches a child', publicPaths: ['/p'], pathname: '/p/x', isPublic: true },
    { name: 'entry matches its trailing slash', publicPaths: ['/p'], pathname: '/p/', isPublic: true },
    { name: 'entry excludes a longer segment', publicPaths: ['/p'], pathname: '/px', isPublic: false },
    { name: 'entry excludes children of a longer segment', publicPaths: ['/p'], pathname: '/px/x', isPublic: false },
    { name: 'trailing-slash prefix matches itself', publicPaths: ['/p/'], pathname: '/p/', isPublic: true },
    { name: 'trailing-slash prefix matches children', publicPaths: ['/p/'], pathname: '/p/x/y', isPublic: true },
    { name: 'trailing-slash prefix requires the slash', publicPaths: ['/p/'], pathname: '/p', isPublic: false },
    { name: 'empty list excludes root', publicPaths: [], pathname: '/', isPublic: false },
    { name: 'empty list excludes other paths', publicPaths: [], pathname: '/p', isPublic: false },
  ]

  for (const { name, publicPaths, pathname, isPublic } of cases) {
    test(`${mode}: ${name}`, async () => {
      process.env.HOLY_AUTH_CHILD_SESSION = mode === 'kill switch' ? '0' : '1'
      const request = new NextRequest(`https://child.example${pathname}`)
      const response = await createHubProxyGuard({ publicPaths })(request)

      if (isPublic) {
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('x-middleware-next'), '1')
        assert.equal(response.headers.get('location'), null)
      } else {
        assert.equal(response.status, 307)
        const location = new URL(response.headers.get('location'))
        assert.equal(location.origin, 'http://127.0.0.1:1')
        assert.equal(location.pathname, '/login')
        assert.equal(location.searchParams.get('next'), request.url)
      }
      assert.deepEqual(boundary.fetchCalls, [])
    })
  }
}
