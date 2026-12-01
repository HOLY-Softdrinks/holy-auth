import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'
import { NextRequest, NextResponse } from 'next/server.js'
import { boundary, isolate, loadSource } from './helpers.mjs'

const cookies = await loadSource('session-cookie')
const callback = await loadSource('hub-callback')
const { expireChildCookies } = await loadSource('refresh-session')
const { createHubProxyGuard } = await loadSource('proxy-guard')
const { getHubSessionResult } = await loadSource('hub-session')

afterEach(() => {
  isolate()
  delete process.env.HOLY_AUTH_PROD_HANDOFF
  delete process.env.HOLY_AUTH_CHILD_SESSION
  boundary.cookies = []
  boundary.getSession = null
  boundary.verifyOtp = null
})

// Why: apps importing the removed constant must fail their typecheck until migrated (PLT-28).
test('the public TypeScript API rejects CHILD_COOKIE_NAME and accepts its replacements', () => {
  const filename = fileURLToPath(new URL('./cookie-api-check.ts', import.meta.url))
  const source = `import { CHILD_COOKIE_NAME, getChildCookieName, hasChildSessionCookie } from '../src/index';
    const name: string = getChildCookieName();
    const present: boolean = hasChildSessionCookie([{ name }]);`
  const options = {
    noEmit: true, skipLibCheck: true, strict: true,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
  }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (name, languageVersion, ...rest) => name === filename
    ? ts.createSourceFile(name, source, languageVersion)
    : getSourceFile(name, languageVersion, ...rest)
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([filename], options, host))
  assert.equal(diagnostics.length, 1, diagnostics.map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n')).join('\n'))
  assert.ok([2305, 2724].includes(diagnostics[0].code))
  assert.match(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n'), /CHILD_COOKIE_NAME/)
})

// Why: selection must stay consistent across readers, writers and app presence checks (PLT-28).
test('cookie names select the deployed or local family on every call', () => {
  for (const [nodeEnv, vercel, vercelEnv, local] of [
    ['development', undefined, undefined, true],
    ['production', undefined, undefined, false],
    ['test', undefined, undefined, false],
    [undefined, undefined, undefined, false],
    ['development', '1', undefined, false],
    ['development', '', undefined, false],
    ['development', undefined, '', false],
    ['development', undefined, 'preview', false],
    ['development', '1', 'development', true],
    ['development', undefined, 'development', true],
    ['production', '1', 'development', false],
    ['development', '1', 'preview', false],
    ['development', '1', 'production', false],
    ['production', '1', 'production', false],
  ]) {
    for (const [key, value] of Object.entries({ NODE_ENV: nodeEnv, VERCEL: vercel, VERCEL_ENV: vercelEnv })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    const name = cookies.getChildCookieName()
    assert.equal(name, local ? 'holy-app-auth-local' : '__Host-holy-app-auth')
    assert.equal(cookies.handoffCookieNames().state, local ? 'hub-handoff-state-local' : '__Host-hub-handoff-state')
    assert.equal(cookies.handoffCookieNames().attempt, local ? 'hub-handoff-attempt-local' : '__Host-hub-handoff-attempt')
    assert.equal(cookies.hasChildSessionCookie([{ name: local ? '__Host-holy-app-auth' : 'holy-app-auth-local' }]), false)
    for (const suffix of ['', '.0', '.1', '.12']) {
      assert.equal(cookies.hasChildSessionCookie([{ name: name + suffix }]), true)
      assert.equal(cookies.hasChildSessionCookie([{ name: 'holy-app-auth' + suffix }]), false)
    }
    for (const suffix of ['.01', '.x', '.-1', '-other']) {
      assert.equal(cookies.hasChildSessionCookie([{ name: name + suffix }]), false)
    }
    assert.equal(cookies.childCookieOptions(false).secure, !local)
    assert.equal(cookies.childCookieOptions(true).secure, true)
  }
})

test('local issuance requires localhost or 127.0.0.1 and deployed issuance requires HTTPS', () => {
  for (const host of ['localhost', '127.0.0.1']) {
    assert.deepEqual(callback.resolveCookieEligibility(new NextRequest(`http://${host}/`)), { secure: false })
  }
  assert.equal(callback.resolveCookieEligibility(new NextRequest('https://child.example/')), null)
  process.env.VERCEL = '1'
  assert.equal(callback.isLocalDevRequest(new NextRequest('http://localhost/')), false)
  assert.equal(callback.resolveCookieEligibility(new NextRequest('http://child.example/')), null)
  assert.deepEqual(callback.resolveCookieEligibility(new NextRequest('https://child.example/')), { secure: true })
  process.env.VERCEL_ENV = 'development'
  for (const host of ['localhost', '127.0.0.1']) {
    assert.equal(callback.isLocalDevRequest(new NextRequest(`http://${host}/`)), true)
    assert.deepEqual(callback.resolveCookieEligibility(new NextRequest(`http://${host}/`)), { secure: false })
  }
  for (const environment of ['preview', 'production']) {
    process.env.VERCEL_ENV = environment
    assert.equal(callback.isLocalDevRequest(new NextRequest('http://localhost/')), false)
    assert.equal(callback.resolveCookieEligibility(new NextRequest('http://localhost/')), null)
  }
})

// Why: cookie deletions must reach the same scope as issuance in every handoff branch (PLT-28).
for (const mode of ['local HTTP', 'local HTTPS', 'preview', 'production']) {
  test(`${mode}: handoff and session deletes retain issuance attributes`, async () => {
    const local = mode.startsWith('local')
    if (!local) process.env.VERCEL_ENV = mode
    process.env.HOLY_AUTH_PROD_HANDOFF = '1'
    const origin = local ? `${mode === 'local HTTP' ? 'http' : 'https'}://localhost:3000` : 'https://child.example'
    const secure = mode !== 'local HTTP'
    const names = cookies.handoffCookieNames()
    const start = callback.redirectToHubHandoff(new NextRequest(`${origin}/reports`))
    const state = start.cookies.get(names.state).value
    boundary.verifyOtp = async (options) => {
      assert.equal(options.cookieOptions.name, cookies.getChildCookieName())
      assert.ok(!options.cookies.getAll().some((cookie) => cookie.name === 'holy-app-auth'))
      options.cookies.setAll([{ name: options.cookieOptions.name, value: 'session', options: options.cookieOptions }])
    }
    const success = await callback.handleHubCallback(new NextRequest(
      `${origin}/__hub/dev-callback?token_hash=th&state=${state}&return_to=/reports`,
      { headers: { cookie: `${names.state}=${state}; ${names.attempt}=1; holy-app-auth=unused` } },
    ))
    assert.equal(success.headers.get('location'), `${origin}/reports`)
    const bail = callback.redirectToHubHandoff(new NextRequest(`${origin}/reports`, {
      headers: { cookie: `${names.attempt}=1` },
    }))
    const scope = (cookie) => ({ secure: !!cookie.secure, path: cookie.path, domain: cookie.domain, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite })
    for (const name of [names.state, names.attempt]) {
      const written = start.cookies.get(name)
      assert.equal(written.secure, secure)
      assert.equal(written.path, '/')
      assert.equal(written.domain, undefined)
      const deleted = success.cookies.get(name)
      assert.equal(deleted.maxAge, 0)
      assert.deepEqual(scope(deleted), scope(written))
    }
    assert.equal(bail.cookies.get(names.attempt).maxAge, 0)
    assert.deepEqual(scope(bail.cookies.get(names.attempt)), scope(start.cookies.get(names.attempt)))
    const cleared = NextResponse.next()
    expireChildCookies(cleared, [cookies.getChildCookieName(), `${cookies.getChildCookieName()}.0`], secure)
    for (const deleted of cleared.cookies.getAll()) {
      assert.equal(deleted.maxAge, 0)
      assert.deepEqual(scope(deleted), scope(success.cookies.get(cookies.getChildCookieName())))
    }
    const devStart = callback.redirectToDevHandoff(new NextRequest(`${origin}/reports`))
    assert.deepEqual(scope(devStart.cookies.get(names.state)), scope(start.cookies.get(names.state)))
  })
}

// Why: old cookie values must never become input to a new session (PLT-28).
test('legacy base and chunk cookies are deleted by name and excluded from session reads', async () => {
  process.env.NODE_ENV = 'production'
  process.env.VERCEL_ENV = 'production'
  const legacyNames = ['holy-app-auth', 'holy-app-auth.0', 'holy-app-auth.1']
  const response = await createHubProxyGuard({ publicPaths: ['/'] })(new NextRequest('https://child.example/', {
    headers: { cookie: legacyNames.map((name) => `${name}=unused`).join('; ') + '; unrelated=keep' },
  }))
  assert.deepEqual(response.cookies.getAll().map((cookie) => cookie.name).sort(), legacyNames.sort())
  for (const deleted of response.cookies.getAll()) {
    assert.equal(deleted.value, '')
    assert.equal(deleted.maxAge, 0)
    assert.equal(deleted.secure, true)
    assert.equal(deleted.path, '/')
    assert.equal(deleted.domain, undefined)
  }
  boundary.cookies = legacyNames.map((name) => ({ name, get value() { throw new Error('legacy value read') } }))
  boundary.getSession = async () => {
    assert.deepEqual(boundary.clientOptions.cookies.getAll(), [])
    assert.equal(boundary.clientOptions.cookieOptions, undefined)
    return { data: { session: null }, error: null }
  }
  assert.deepEqual(await getHubSessionResult(), { status: 'none' })
})
