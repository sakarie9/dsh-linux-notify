import { execFile } from 'node:child_process'
import z from '@deepseek-ai/schemastery'

const events = ['completed', 'blocked', 'error', 'max-tokens', 'approval', 'question']
const rule = z.object({
  enabled: z.boolean().default(true),
  urgency: z.union(['inherit', 'low', 'normal', 'critical']).default('inherit'),
  timeoutMs: z.number().min(-2).max(2147483647).step(1).default(-2),
})

export const Config = z.object({
  ...Object.fromEntries(events.map(key => [key, rule.default({}).volatile()])),
  urgency: z.union(['low', 'normal', 'critical']).default('normal').volatile()
    .description('通知优先级：low（低）、normal（普通）、critical（紧急）。'),
  timeoutMs: z.number().min(-1).max(2147483647).step(1).default(-1).volatile()
    .description('通知显示时长（毫秒）。-1 使用系统默认，0 请求常驻。部分桌面环境会忽略此设置。'),
})

const endings = new Map([
  ['completed', '本轮任务已完成'],
  ['blocked', '任务受阻，请查看会话'],
  ['error', '任务出错，请查看会话'],
  ['max-tokens', '已达到输出上限，请查看会话'],
])

function notify(key, title, session, config, onId) {
  const overrides = config[key].get()
  if (overrides.enabled === false) return
  const urgency = overrides.urgency && overrides.urgency !== 'inherit' ? overrides.urgency : config.urgency.get()
  const timeoutMs = overrides.timeoutMs >= -1 ? overrides.timeoutMs : config.timeoutMs.get()
  const id = session?.id?.slice(-8).replace(/[^a-zA-Z0-9_-]/g, '')
  const body = id ? `DeepSeek Harness · 会话 ${id}` : 'DeepSeek Harness'
  const args = ['-a', 'DeepSeek Harness', '-i', 'dialog-information', '-u', urgency]
  if (onId) args.push('-p')
  if (timeoutMs !== -1) args.push('-t', String(timeoutMs))
  execFile('notify-send', [...args, '--', title, body],
    { timeout: 5000 }, (error, stdout) => {
      if (onId && !error && /^[1-9]\d{0,9}$/.test(stdout?.trim())) onId(stdout.trim())
      if (error) console.warn('[dsh-linux-notify] 通知发送失败', error.code)
    })
}

// A request may finish before notify-send returns its ID. Keep cleanup local
// to that request so concurrent approvals never close one another's notifications.
function waitForRequest(key, title, request, config, pending) {
  let done = false
  let id
  function close() {
    if (!id) return
    execFile('gdbus', ['call', '--session', '--dest', 'org.freedesktop.Notifications',
      '--object-path', '/org/freedesktop/Notifications', '--method',
      'org.freedesktop.Notifications.CloseNotification', id], { timeout: 3000 }, error => {
      if (error) console.warn('[dsh-linux-notify] 无法撤销通知', error.code)
    })
    id = undefined
  }
  const timer = setTimeout(() => {
    if (done || request.signal?.aborted) return
    notify(key, title, request.agent?.session, config, value => {
      id = value
      if (done) close()
    })
  }, 500)
  function finish() {
    if (done) return
    done = true
    clearTimeout(timer)
    pending.delete(finish)
    request.signal?.removeEventListener('abort', finish)
    close()
  }
  pending.add(finish)
  request.signal?.addEventListener('abort', finish, { once: true })
  return finish
}

export function apply(ctx, config) {
  if (process.platform !== 'linux') return
  const pending = new Set()
  ctx.effect(() => () => {
    for (const finish of pending) finish()
    pending.clear()
  })

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end' || session.header.origin === 'subagent') return
    const title = endings.get(event.data.reason.kind)
    if (title) notify(event.data.reason.kind, title, session, config)
  }, { global: true })

  for (const [event, key, title] of [
    ['approval/request', 'approval', '等待审批，请返回会话确认操作'],
    ['user-questions/request', 'question', '等待回答，请返回会话查看问题'],
  ]) {
    ctx.on(event, async (request, next) => {
      const finish = waitForRequest(key, title, request, config, pending)
      try {
        return await next()
      } finally {
        finish()
      }
    }, { global: true, prepend: true })
  }
}
