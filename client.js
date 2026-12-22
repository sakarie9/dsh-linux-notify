window.__ModuleLoader__.load({
  id: '@local/dsh-linux-notify',
  factory(require) {
    const { createElement: h, useState, useSyncExternalStore } = require('react')
    const presets = {
      completed: ['low', 3000], approval: ['critical', 0], question: ['critical', 0],
      blocked: ['normal', 10000], error: ['critical', 0], 'max-tokens': ['normal', 10000],
    }
    const keys = Object.keys(presets)
    const messages = {
      zh: {
        completed: '本轮完成', approval: '等待审批', question: '等待回答', blocked: '任务受阻', error: '任务出错', 'max-tokens': '输出达上限',
        preset: '套用推荐分级', reset: '全部恢复继承', inherit: '继承默认', defaults: '全局默认', rules: '按事件设置',
        help: '取消勾选可关闭通知。时长留空继承默认，-1 使用系统默认。套用方案后点击保存生效。',
        pending: '有未保存的更改',
        title: '通知设置', urgency: '通知优先级', low: '低', normal: '普通', critical: '紧急',
        timeout: '显示时长（毫秒）', hint: '-1 使用系统默认，0 请求常驻，5000 表示 5 秒。部分桌面环境会忽略此设置。',
        save: '保存', saving: '保存中…', saved: '已保存', failed: '未能保存，请检查连接和写入权限后重试。',
        conflict: '设置已在其他地方更改，请重新打开详情查看最新值。',
        loading: '正在加载通知设置…', unavailable: '设置不可用，请确认插件已启用并刷新页面。', readonly: '当前设置为只读。',
      },
      en: {
        completed: 'Turn completed', approval: 'Approval needed', question: 'Answer needed', blocked: 'Blocked', error: 'Error', 'max-tokens': 'Output limit',
        preset: 'Use recommended levels', reset: 'Inherit all defaults', inherit: 'Inherit', defaults: 'Global defaults', rules: 'Per event',
        help: 'Uncheck to disable. Leave duration blank to inherit, or use -1 for the system default. Save to apply.',
        pending: 'Unsaved changes',
        title: 'Notification settings', urgency: 'Urgency', low: 'Low', normal: 'Normal', critical: 'Critical',
        timeout: 'Duration (ms)', hint: '-1 uses the desktop default, 0 requests no expiry, and 5000 means 5 seconds. Some desktops ignore this setting.',
        save: 'Save', saving: 'Saving…', saved: 'Saved', failed: 'Could not save. Check connectivity and write access, then retry.',
        conflict: 'Settings changed elsewhere. Reopen the details to see the latest values.',
        loading: 'Loading notification settings…', unavailable: 'Settings unavailable. Check that the plugin is enabled and refresh.', readonly: 'These settings are read-only.',
      },
    }
    const control = { font: 'inherit', color: 'inherit', background: 'transparent', border: '1px solid currentColor', borderRadius: 6, padding: '6px 10px' }
    return {
      inject: ['slots', 'configForms', 'locale'],
      apply(ctx) {
        const ns = 'dsh-linux-notify'
        ctx.effect(() => ctx.locale.register(ns, messages))
        const t = ctx.locale.bind(ns)
        const form = ctx.configForms.get(ns)
        const subscribe = listener => form.subscribe(listener)
        function Settings() {
          const state = useSyncExternalStore(subscribe, () => form.getSnapshot())
          const [draft, setDraft] = useState(null)
          const [status, setStatus] = useState('')
          if (!state.value || state.status !== 'ready') return h('p', null, t(state.status === 'loading' ? 'loading' : 'unavailable'))
          const values = draft ?? state.value
          const busy = status === 'saving' || !state.writable
          function edit(changes) {
            setDraft({ ...values, revision: draft?.revision ?? state.revision, ...changes })
            setStatus('pending')
          }
          function applyPreset(recommended) {
            edit(Object.fromEntries(keys.map(key => [key, {
              enabled: values[key]?.enabled !== false, urgency: recommended ? presets[key][0] : 'inherit',
              timeoutMs: recommended ? presets[key][1] : -2,
            }])))
          }
          async function save(event) {
            event.preventDefault()
            if (busy || !draft) return
            setStatus('saving')
            try {
              const ok = await form.mutate([
                { op: 'set', path: ['urgency'], value: draft.urgency },
                { op: 'set', path: ['timeoutMs'], value: Number(draft.timeoutMs) },
                ...keys.map(key => {
                  const rule = draft[key] ?? {}
                  const timeout = rule.timeoutMs
                  return { op: 'set', path: [key], value: {
                    enabled: rule.enabled !== false, urgency: rule.urgency ?? 'inherit',
                    timeoutMs: timeout === '' || timeout == null ? -2 : Number(timeout),
                  } }
                }),
              ], draft.revision)
              if (ok) setDraft(null)
              setStatus(ok ? 'saved' : form.getSnapshot().revision !== draft.revision ? 'conflict' : 'failed')
            } catch { setStatus('failed') }
          }
          const row = { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }
          function fields(key) {
            const current = key ? values[key] ?? {} : values
            const update = changes => edit(key ? { [key]: { ...current, ...changes } } : changes)
            const disabled = busy
            const levels = ['low', 'normal', 'critical']
            if (key) levels.unshift('inherit')
            const label = { display: 'grid', gap: 4, flex: '1 1 130px', minWidth: 0 }
            return h('div', { key: key || 'defaults', style: row },
              key && h('label', { style: { flex: '1 1 120px' } },
                h('input', { type: 'checkbox', disabled: busy, checked: current.enabled !== false,
                  onChange: e => update({ enabled: e.target.checked }) }), ' ', t(key)),
              h('label', { style: label }, t('urgency'), h('select', { style: control, disabled,
                value: current.urgency ?? 'inherit', onChange: e => update({ urgency: e.target.value }) },
                levels.map(level => h('option', { key: level, value: level }, t(level))))),
              h('label', { style: label }, t('timeout'), h('input', {
                style: { ...control, minWidth: 0 }, type: 'number', required: !key, min: -1, max: 2147483647, step: 1,
                placeholder: t('inherit'), disabled, value: current.timeoutMs === -2 ? '' : current.timeoutMs ?? '',
                onChange: e => update({ timeoutMs: e.target.value }),
              })))
          }
          return h('form', { onSubmit: save, style: { display: 'grid', gap: 12 } },
            h('strong', null, t('title'), ' · ', t('defaults')), fields(null), h('small', null, t('hint')),
            h('strong', null, t('rules')), h('small', null, t('help')),
            h('div', { style: row }, ...['preset', 'reset'].map(action => h('button', {
              key: action, type: 'button', style: control, disabled: busy, onClick: () => applyPreset(action === 'preset'),
            }, t(action)))),
            ...keys.map(fields),
            h('div', { style: row }, h('span', { role: 'status' }, !state.writable ? t('readonly') : status ? t(status) : ''),
              h('button', { style: { ...control, opacity: busy || !draft ? 0.55 : 1 }, type: 'submit', disabled: busy || !draft }, t('save'))))
        }
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: '@local/dsh-linux-notify',
        }, Settings))
      },
    }
  },
})
