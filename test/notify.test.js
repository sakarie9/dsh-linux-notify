import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import { apply, Config } from '../index.js'

function setup(t, config = {}) {
  const calls = [], closed = []
  const exec = t.mock.method(childProcess, 'execFile', (cmd, args) => {
    if (cmd === 'gdbus') return closed.push(args.at(-1))
    assert.equal(cmd, 'notify-send')
    calls.push(args)
  })
  syncBuiltinESMExports()
  t.after(() => {
    exec.mock.restore()
    syncBuiltinESMExports()
  })
  const handlers = {}
  let dispose
  apply({
    on(event, handler) { handlers[event] = handler },
    effect(start) { dispose = start() },
  }, Config(config))
  function end(kind, origin = 'user') {
    handlers['session/event']({ id: 'private-12345678', header: { origin } },
      { type: 'turn/end', data: { reason: { kind } } })
  }
  return { calls, handlers, dispose, end, closed, exec }
}

test('rejects invalid urgency and out-of-range or fractional durations', () => {
  assert.throws(() => Config({ urgency: 'high' }))
  for (const timeoutMs of [-2, 1.5, 2147483648]) assert.throws(() => Config({ timeoutMs }))
})

test('only supported main turns notify; defaults omit timeout and trim session ID', t => {
  const { calls, end } = setup(t)
  end('completed', 'subagent')
  end('unknown')
  assert.equal(calls.length, 0)
  for (const kind of ['completed', 'error', 'blocked', 'max-tokens']) end(kind)
  assert.equal(calls.length, 4)
  for (const args of calls) {
    assert.deepEqual(args.slice(4, 7), ['-u', 'normal', '--'])
    assert.equal(args.at(-1), 'DeepSeek Harness · 会话 12345678')
  }
})

test('zero is an explicit request to keep the notification', t => {
  const { calls, end } = setup(t, { urgency: 'critical', timeoutMs: 0 })
  end('error')
  assert.deepEqual(calls[0].slice(4, 9), ['-u', 'critical', '-t', '0', '--'])
})

for (const event of ['approval/request', 'user-questions/request']) {
  test(`${event}: notify only while pending and stop on disposal`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { handlers, calls, dispose } = setup(t, { urgency: 'low', timeoutMs: 8000 })
    const request = handlers[event]
    await request({}, async () => {})
    await request({ signal: AbortSignal.abort() }, () => t.mock.timers.tick(500))
    await request({}, () => {
      t.mock.timers.tick(499)
      assert.equal(calls.length, 0)
      t.mock.timers.tick(1)
      assert.deepEqual(calls[0].slice(4, 9), ['-u', 'low', '-p', '-t', '8000'])
    })
    await request({}, () => {
      dispose()
      t.mock.timers.tick(500)
    })
    assert.equal(calls.length, 1)
  })
}


test('rules override independently and preserve inherited settings', t => {
  const { calls, end } = setup(t, { urgency: 'low', timeoutMs: 8000,
    completed: { enabled: false }, blocked: { timeoutMs: -1 }, error: { urgency: 'critical' },
  })
  for (const key of ['completed', 'blocked', 'error']) end(key)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].slice(4, 7), ['-u', 'low', '--'])
  assert.deepEqual(calls[1].slice(4, 9), ['-u', 'critical', '-t', '8000', '--'])
})

test('concurrent prompts close their own IDs even after a late response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { handlers, closed, exec } = setup(t)
  const abort = new AbortController()
  const first = handlers['approval/request']({ signal: abort.signal }, () => {})
  const second = handlers['user-questions/request']({}, () => {})
  t.mock.timers.tick(500)
  const callbacks = exec.mock.calls.map(call => call.arguments[3])
  callbacks[0](null, '42')
  abort.abort()
  assert.deepEqual(closed, ['42'])
  await Promise.all([first, second])
  callbacks[1](null, '57')
  assert.deepEqual(closed, ['42', '57'])
})
