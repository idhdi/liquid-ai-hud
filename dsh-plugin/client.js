// Browser half of the HUD bridge: the row configuration page in Plugins.
// The Host half stays responsible for observing agents and reporting to HUD;
// this module only edits the row's Config fields through the owner-supplied
// config form.
window.__ModuleLoader__.load({
  id: 'liquid-ai-hud-dsh',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const NS = 'liquid-ai-hud';
    const ROW_ID = 'liquid-ai-hud-bridge';
    const CONFIG_SLOT_KEY = 'liquid-ai-hud-dsh#liquid-ai-hud-bridge';
    const DEFAULT_BASE_URL = 'http://127.0.0.1:17861';
    const DEFAULT_TIMEOUT_MS = 1000;
    const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

    const en = {
      summary: 'Reports DSH agent activity to a local Liquid AI HUD daemon.',
      baseUrl: 'HUD daemon address',
      baseUrlHint: 'Default: http://127.0.0.1:17861. Use an http(s) loopback origin: 127.0.0.1, localhost or [::1], with an optional port. Do not include a path, query, fragment or credentials; port 0 is not allowed.',
      baseUrlRequired: 'Enter the HUD daemon address.',
      baseUrlInvalid: 'Enter a valid http(s) address, such as http://127.0.0.1:17861.',
      baseUrlScheme: 'Only http:// and https:// addresses are supported.',
      baseUrlRemote: 'Only loopback hosts are allowed: 127.0.0.1, localhost or [::1].',
      baseUrlCredentials: 'Remove the username and password; credentials are not supported.',
      baseUrlPortZero: 'Port 0 is not allowed. Use the port the HUD daemon listens on.',
      baseUrlNotOrigin: 'Enter only the origin (scheme, host and optional port). Paths, queries and fragments are not used.',
      timeoutMs: 'Report timeout (ms)',
      timeoutMsHint: 'Default: 1000. Enter a number from 50 to 30000. Fractions are rounded down. Each report times out after this long.',
      timeoutMsRequired: 'Enter a timeout in milliseconds.',
      timeoutMsInvalid: 'Enter a number from 50 to 30000.',
      reset: 'Restore default',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard changes',
      saved: 'Saved.',
      readOnly: 'This deployment stores settings read-only.',
      unavailable: 'This plugin is not loaded, so it cannot be configured right now.',
      loading: 'Reading configuration…',
      saveRejected: 'The Host rejected these values. They may be overridden by a higher configuration layer, conflict with a newer revision, or fail Host validation; your draft was kept.',
      saveError: 'Could not save: ',
    };

    const zh = {
      summary: '把 DSH 的 agent 活动上报到本机 Liquid AI HUD daemon。',
      baseUrl: 'HUD daemon 地址',
      baseUrlHint: '默认：http://127.0.0.1:17861。只支持 http(s) 回环源：127.0.0.1、localhost 或 [::1]，可带端口。不要填写路径、查询、片段或凭据；端口不能为 0。',
      baseUrlRequired: '请输入 HUD daemon 地址。',
      baseUrlInvalid: '请输入有效的 http(s) 地址，例如 http://127.0.0.1:17861。',
      baseUrlScheme: '仅支持 http:// 和 https:// 地址。',
      baseUrlRemote: '仅支持本机回环地址：127.0.0.1、localhost 或 [::1]。',
      baseUrlCredentials: '请移除用户名和密码；不支持凭据。',
      baseUrlPortZero: '端口不能为 0；请填写 HUD daemon 实际监听的端口。',
      baseUrlNotOrigin: '只填写源地址（协议、主机和可选端口）；路径、查询和片段不会被使用。',
      timeoutMs: '上报超时（毫秒）',
      timeoutMsHint: '默认：1000。请输入 50 到 30000 之间的数字；小数会向下取整。每次上报超过这个时间即视为超时。',
      timeoutMsRequired: '请输入以毫秒为单位的超时时间。',
      timeoutMsInvalid: '请输入 50 到 30000 之间的数字。',
      reset: '恢复默认值',
      save: '保存',
      saving: '保存中…',
      discard: '放弃更改',
      saved: '已保存。',
      readOnly: '本部署的设置为只读。',
      unavailable: '该插件当前未加载，暂时无法配置。',
      loading: '正在读取配置…',
      saveRejected: 'Host 拒绝了这些值：可能被更高层配置覆盖、与更新的配置版本冲突，或未通过 Host 校验；草稿已保留。',
      saveError: '保存失败：',
    };

    const DEFAULTS = {
      baseUrl: DEFAULT_BASE_URL,
      timeoutMs: String(DEFAULT_TIMEOUT_MS),
    };

    function validateBaseUrl(text) {
      const trimmed = String(text ?? '').trim();
      if (trimmed === '') return { ok: false, error: 'baseUrlRequired' };
      let url;
      try {
        url = new URL(trimmed);
      } catch {
        return { ok: false, error: 'baseUrlInvalid' };
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, error: 'baseUrlScheme' };
      }
      if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
        return { ok: false, error: 'baseUrlRemote' };
      }
      if (url.username || url.password) {
        return { ok: false, error: 'baseUrlCredentials' };
      }
      if (url.port === '0') {
        return { ok: false, error: 'baseUrlPortZero' };
      }
      if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
        return { ok: false, error: 'baseUrlNotOrigin' };
      }
      if (!url.origin || url.origin === 'null') {
        return { ok: false, error: 'baseUrlInvalid' };
      }
      return { ok: true, value: url.origin };
    }

    function validateTimeout(text) {
      const trimmed = String(text ?? '').trim();
      if (trimmed === '') return { ok: false, error: 'timeoutMsRequired' };
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed < 50 || parsed > 30_000) {
        return { ok: false, error: 'timeoutMsInvalid' };
      }
      return { ok: true, value: Math.floor(parsed) };
    }

    function readAccepted(form) {
      const snapshot = form && form.state ? form.state : undefined;
      const value = snapshot && snapshot.value && typeof snapshot.value === 'object' ? snapshot.value : {};
      return {
        baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : DEFAULT_BASE_URL,
        timeoutMs: typeof value.timeoutMs === 'number' && Number.isFinite(value.timeoutMs)
          ? value.timeoutMs
          : DEFAULT_TIMEOUT_MS,
      };
    }

    function formatAccepted(accepted) {
      return {
        baseUrl: accepted.baseUrl,
        timeoutMs: String(accepted.timeoutMs),
      };
    }

    function buildSavePlan(draft, accepted) {
      const errors = {};
      const ops = [];
      const values = {};
      const baseResult = validateBaseUrl(draft.baseUrl);
      if (!baseResult.ok) {
        errors.baseUrl = baseResult.error;
      } else {
        values.baseUrl = baseResult.value;
        if (baseResult.value !== accepted.baseUrl) {
          ops.push({ op: 'set', path: ['baseUrl'], value: baseResult.value });
        }
      }
      const timeoutResult = validateTimeout(draft.timeoutMs);
      if (!timeoutResult.ok) {
        errors.timeoutMs = timeoutResult.error;
      } else {
        values.timeoutMs = timeoutResult.value;
        if (timeoutResult.value !== accepted.timeoutMs) {
          ops.push({ op: 'set', path: ['timeoutMs'], value: timeoutResult.value });
        }
      }
      return { ok: Object.keys(errors).length === 0, errors, ops, values };
    }

    const styles = `
.liquid-ai-hud-config { display: flex; flex-direction: column; }
.liquid-ai-hud-field { display: flex; flex-direction: column; gap: 6px; padding: 12px 0; }
.liquid-ai-hud-field + .liquid-ai-hud-field { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.liquid-ai-hud-head { display: flex; align-items: center; gap: 8px; }
.liquid-ai-hud-label { flex: 1; min-width: 0; margin: 0; font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.liquid-ai-hud-reset { border: none; background: none; padding: 0; font: inherit; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.liquid-ai-hud-reset:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.liquid-ai-hud-reset:disabled { cursor: default; opacity: 0.5; }
.liquid-ai-hud-input { box-sizing: border-box; width: 100%; height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.5; }
.liquid-ai-hud-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.liquid-ai-hud-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
.liquid-ai-hud-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
.liquid-ai-hud-hint, .liquid-ai-hud-error, .liquid-ai-hud-notice { margin: 0; font-size: 12px; line-height: 1.5; }
.liquid-ai-hud-hint { color: var(--dsw-alias-label-tertiary); }
.liquid-ai-hud-error { color: var(--dsw-alias-state-error-primary); }
.liquid-ai-hud-notice { color: var(--dsw-alias-label-tertiary); margin-bottom: 12px; }
.liquid-ai-hud-saved { color: var(--dsw-alias-state-success-primary); }
.liquid-ai-hud-footer { display: flex; align-items: center; gap: 8px; padding-top: 16px; }
.liquid-ai-hud-status { flex: 1; min-width: 0; }
.liquid-ai-hud-action { appearance: none; border: 1px solid transparent; border-radius: var(--dsw-radius-md); padding: 5px 14px; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; }
.liquid-ai-hud-action:disabled { opacity: 0.4; cursor: default; }
.liquid-ai-hud-discard { background: transparent; border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.liquid-ai-hud-save { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
.liquid-ai-hud-action:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
`;
    function HudConfigForm(props) {
      const { t, form, view } = props;
      const tr = (key) => {
        if (typeof t === 'function') {
          const text = t(key);
          if (typeof text === 'string' && text !== key) return text;
        }
        return en[key] ?? key;
      };

      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [failure, setFailure] = useState(null);
      const [saved, setSaved] = useState(false);
      const baselineRef = useRef(null);
      const mountedRef = useRef(true);
      useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
      }, []);

      if (view === 'summary') return h('span', null, tr('summary'));

      const status = form && form.state ? form.state.status : 'loading';
      const writable = Boolean(form && form.state && form.state.writable);
      const accepted = readAccepted(form);
      const acceptedDraft = formatAccepted(accepted);
      const current = draft ?? acceptedDraft;
      const plan = buildSavePlan(current, accepted);
      const changedText = draft !== null && (current.baseUrl !== acceptedDraft.baseUrl || current.timeoutMs !== acceptedDraft.timeoutMs);
      const dirty = plan.ok ? plan.ops.length > 0 : changedText;
      const disabled = !writable || saving;

      const beginEdit = () => {
        if (baselineRef.current === null && form && form.state) baselineRef.current = form.state;
      };
      const edit = (field, value) => {
        if (disabled) return;
        beginEdit();
        setDraft({ ...current, [field]: value });
        setFailure(null);
        setSaved(false);
      };
      const resetField = (field) => {
        if (disabled) return;
        beginEdit();
        setDraft({ ...current, [field]: DEFAULTS[field] });
        setFailure(null);
        setSaved(false);
      };
      const discard = () => {
        if (saving) return;
        setDraft(null);
        baselineRef.current = null;
        setFailure(null);
        setSaved(false);
      };
      const save = async () => {
        if (disabled || !plan.ok || plan.ops.length === 0) return;
        beginEdit();
        setSaving(true);
        setFailure(null);
        setSaved(false);
        try {
          const revision = baselineRef.current ? baselineRef.current.revision : form.state.revision;
          const acceptedByHost = await form.mutate(plan.ops, revision);
          if (!mountedRef.current) return;
          if (acceptedByHost) {
            setDraft(null);
            baselineRef.current = null;
            setSaved(true);
          } else {
            setFailure({ key: 'saveRejected' });
          }
        } catch (error) {
          if (!mountedRef.current) return;
          const detail = error && typeof error.message === 'string' && error.message !== '' ? error.message : String(error);
          setFailure({ message: tr('saveError') + detail });
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      };

      if (status === 'loading') {
        return h(React.Fragment, null,
          h('style', null, styles),
          h('p', { className: 'liquid-ai-hud-notice', role: 'status' }, tr('loading')));
      }
      if (!form || status === 'unavailable') {
        return h(React.Fragment, null,
          h('style', null, styles),
          h('p', { className: 'liquid-ai-hud-notice', role: 'status' }, tr('unavailable')));
      }

      const field = (name, labelKey, hintKey, inputMode) => {
        const id = 'plugin-config-liquid-ai-hud-' + name;
        const messageId = id + '-message';
        const errorKey = draft !== null ? plan.errors[name] : undefined;
        const invalid = Boolean(errorKey);
        const message = invalid ? tr(errorKey) : tr(hintKey);
        const differsFromDefault = current[name] !== DEFAULTS[name];
        return h('div', { className: 'liquid-ai-hud-field', key: name },
          h('div', { className: 'liquid-ai-hud-head' },
            h('label', { className: 'liquid-ai-hud-label', htmlFor: id }, tr(labelKey)),
            differsFromDefault
              ? h('button', {
                  type: 'button',
                  className: 'liquid-ai-hud-reset',
                  disabled,
                  onClick: () => resetField(name),
                }, tr('reset'))
              : null),
          h('input', {
            id,
            className: 'liquid-ai-hud-input',
            type: 'text',
            value: current[name],
            spellCheck: false,
            autoComplete: 'off',
            ...(inputMode === 'numeric' ? { inputMode: 'numeric' } : {}),
            ...(invalid ? { 'aria-invalid': true } : {}),
            'aria-describedby': messageId,
            disabled,
            onChange: (event) => edit(name, event.target.value),
          }),
          h('p', { id: messageId, className: invalid ? 'liquid-ai-hud-error' : 'liquid-ai-hud-hint' }, message));
      };

      return h(React.Fragment, null,
        h('style', null, styles),
        h('div', { className: 'liquid-ai-hud-config' },
          writable ? null : h('p', { className: 'liquid-ai-hud-notice', role: 'status' }, tr('readOnly')),
          field('baseUrl', 'baseUrl', 'baseUrlHint'),
          field('timeoutMs', 'timeoutMs', 'timeoutMsHint', 'numeric'),
          h('div', { className: 'liquid-ai-hud-footer' },
            failure || saved
              ? h('p', {
                  className: failure ? 'liquid-ai-hud-error liquid-ai-hud-status' : 'liquid-ai-hud-saved liquid-ai-hud-status',
                  role: failure ? 'alert' : 'status',
                }, failure ? (failure.message ?? tr(failure.key)) : tr('saved'))
              : null,
            draft !== null
              ? h('button', {
                  type: 'button',
                  className: 'liquid-ai-hud-action liquid-ai-hud-discard',
                  disabled: saving,
                  onClick: discard,
                }, tr('discard'))
              : null,
            h('button', {
              type: 'button',
              className: 'liquid-ai-hud-action liquid-ai-hud-save',
              disabled: disabled || !plan.ok || !dirty || plan.ops.length === 0,
              onClick: save,
            }, saving ? tr('saving') : tr('save')))));
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'liquid-ai-hud: config locale');
        ctx.effect(
          () => ctx.configForms.whileServed([ROW_ID], () => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key: CONFIG_SLOT_KEY,
            locale: NS,
          }, HudConfigForm))),
          'liquid-ai-hud: config page',
        );
      },
      __test: {
        en,
        zh,
        NS,
        ROW_ID,
        CONFIG_SLOT_KEY,
        DEFAULTS,
        validateBaseUrl,
        validateTimeout,
        readAccepted,
        formatAccepted,
        buildSavePlan,
      },
    };
  },
});
