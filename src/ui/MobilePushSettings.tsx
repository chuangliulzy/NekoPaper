import React, { useEffect, useState } from 'react';

export type MobilePushProvider = 'bark' | 'ntfy' | 'webhook';
export type MobilePushTriggerScope = 'companion' | 'all';
export type MobilePushBarkLevel = 'timeSensitive' | 'active' | 'passive';

export interface MobilePushConfigSummary {
  enabled: boolean;
  provider: MobilePushProvider;
  endpointUrl: string;
  hasAuthToken: boolean;
  triggerScope: MobilePushTriggerScope;
  notifyOnError: boolean;
  privacyMode: boolean;
  clickUrlOverride: string;
  autoReturnUrl: string;
  barkLevel: MobilePushBarkLevel;
  barkSound: string;
  barkGroup: string;
  lastSentAt: string | null;
  lastError: string | null;
  lastResult: { ok: boolean; status: number; provider: string } | null;
}

export interface MobilePushConfigPatch {
  enabled?: boolean;
  provider?: MobilePushProvider;
  endpointUrl?: string;
  authToken?: string;
  clearAuthToken?: boolean;
  triggerScope?: MobilePushTriggerScope;
  notifyOnError?: boolean;
  privacyMode?: boolean;
  clickUrlOverride?: string;
  barkLevel?: MobilePushBarkLevel;
  barkSound?: string;
  barkGroup?: string;
}

interface Props {
  companionMode?: boolean;
  loadConfig: () => Promise<MobilePushConfigSummary | null>;
  onSave: (patch: MobilePushConfigPatch) => Promise<{ ok: boolean; config?: MobilePushConfigSummary; error?: string }>;
  onTest: () => Promise<{ ok: boolean; config?: MobilePushConfigSummary; error?: string }>;
}

const PROVIDER_META: Record<MobilePushProvider, { label: string; placeholder: string; hint: string }> = {
  bark: {
    label: 'Bark（iOS App Store 免费推荐，无需签名）',
    placeholder: 'https://api.day.app/你的Key/',
    hint: '在 iPhone App Store 免费下载「Bark - 给你的手机发推送」，允许通知后直接复制首页链接粘贴到下方即可（自动识别并清理示例后缀）。',
  },
  ntfy: {
    label: 'ntfy（iOS 外区 / Android 开源推送）',
    placeholder: 'https://ntfy.sh/你的随机私密主题',
    hint: '在手机 ntfy App 订阅一个自定义随机私密主题，填入 https://ntfy.sh/<主题名> 或自建地址。',
  },
  webhook: {
    label: '通用 Webhook（JSON POST）',
    placeholder: 'https://example.com/webhook',
    hint: '向目标 URL 发送 JSON POST（含 title / body / text / content / clickUrl 字段），兼容自定义机器人与自动化工作流。',
  },
};

function formatTimeShort(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

export function MobilePushSettings({ companionMode = false, loadConfig, onSave, onTest }: Props) {
  const [loaded, setLoaded] = useState(false);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<MobilePushProvider>('bark');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [authTokenDraft, setAuthTokenDraft] = useState('');
  const [hasAuthToken, setHasAuthToken] = useState(false);
  const [triggerScope, setTriggerScope] = useState<MobilePushTriggerScope>('companion');
  const [notifyOnError, setNotifyOnError] = useState(true);
  const [privacyMode, setPrivacyMode] = useState(true);
  const [clickUrlOverride, setClickUrlOverride] = useState('');
  const [autoReturnUrl, setAutoReturnUrl] = useState('');
  const [barkLevel, setBarkLevel] = useState<MobilePushBarkLevel>('timeSensitive');
  const [barkGroup, setBarkGroup] = useState('NekoPaper');
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const applySummary = (cfg: MobilePushConfigSummary) => {
    setEnabled(Boolean(cfg.enabled));
    setProvider(cfg.provider || 'bark');
    setEndpointUrl(cfg.endpointUrl || '');
    setHasAuthToken(Boolean(cfg.hasAuthToken));
    setTriggerScope(cfg.triggerScope || 'companion');
    setNotifyOnError(cfg.notifyOnError !== false);
    setPrivacyMode(cfg.privacyMode !== false);
    setClickUrlOverride(cfg.clickUrlOverride || '');
    setAutoReturnUrl(cfg.autoReturnUrl || '');
    setBarkLevel(cfg.barkLevel || 'timeSensitive');
    setBarkGroup(cfg.barkGroup || 'NekoPaper');
    setLastSentAt(cfg.lastSentAt || null);
    setLastError(cfg.lastError || null);
  };

  useEffect(() => {
    let cancelled = false;
    void loadConfig().then((cfg) => {
      if (cancelled) return;
      if (!cfg) {
        setSupported(false);
      } else {
        setSupported(true);
        applySummary(cfg);
      }
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!loaded || !supported) return null;

  const buildPatch = (overrides?: Partial<MobilePushConfigPatch>): MobilePushConfigPatch => {
    const patch: MobilePushConfigPatch = {
      enabled,
      provider,
      endpointUrl: endpointUrl.trim(),
      triggerScope,
      notifyOnError,
      privacyMode,
      clickUrlOverride: clickUrlOverride.trim(),
      barkLevel,
      barkGroup: barkGroup.trim() || 'NekoPaper',
      ...overrides,
    };
    if (authTokenDraft.trim()) {
      patch.authToken = authTokenDraft.trim();
    }
    return patch;
  };

  const handleSave = async (overrides?: Partial<MobilePushConfigPatch>, quiet = false) => {
    if (busy) return false;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onSave(buildPatch(overrides));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: res.error || '保存失败' });
        return false;
      }
      if (res.config) applySummary(res.config);
      setAuthTokenDraft('');
      if (!quiet) {
        setFeedback({ kind: 'ok', text: '推送设置已保存' });
      }
      return true;
    } finally {
      setBusy(false);
    }
  };

  const handleClearToken = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onSave({ clearAuthToken: true });
      if (!res.ok) {
        setFeedback({ kind: 'err', text: res.error || '清除 Token 失败' });
        return;
      }
      if (res.config) applySummary(res.config);
      setAuthTokenDraft('');
      setFeedback({ kind: 'ok', text: '已清除鉴权 Token' });
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    if (busy) return;
    if (!endpointUrl.trim()) {
      setFeedback({ kind: 'err', text: '请先填写推送地址（URL）' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const saveRes = await onSave(buildPatch());
      if (!saveRes.ok) {
        setFeedback({ kind: 'err', text: saveRes.error || '保存推送地址失败' });
        return;
      }
      if (saveRes.config) applySummary(saveRes.config);
      setAuthTokenDraft('');

      const testRes = await onTest();
      if (testRes.config) applySummary(testRes.config);
      if (!testRes.ok) {
        setFeedback({ kind: 'err', text: testRes.error || '测试推送发送失败' });
        return;
      }
      setFeedback({ kind: 'ok', text: '测试通知已发送，请查看手机弹窗。' });
    } finally {
      setBusy(false);
    }
  };

  const meta = PROVIDER_META[provider];
  const currentMobileOrigin =
    companionMode &&
    typeof window !== 'undefined' &&
    /^https?:$/.test(window.location.protocol) &&
    window.location.hostname !== '127.0.0.1' &&
    window.location.hostname !== 'localhost'
      ? `${window.location.origin}/`
      : '';
  const effectiveAutoUrl = currentMobileOrigin || autoReturnUrl;

  return (
    <div className="card-box companion-settings-card">
      <div className="row">
        <div>
          <strong>手机后台推送提醒（iOS / Android）</strong>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            手机发送后可放心切去刷其他 App，电脑端彻底写完后自动弹窗提醒并一键回跳
          </div>
        </div>
        <label className="st-switch" title="开启或关闭手机后台推送提醒">
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(e) => {
              const nextEnabled = e.currentTarget.checked;
              setEnabled(nextEnabled);
              if (endpointUrl.trim() || !nextEnabled) {
                void handleSave({ enabled: nextEnabled }, true);
              }
            }}
          />
          <span className="st-slider" />
        </label>
      </div>

      <div className="companion-settings-body">
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="companion-field" style={{ flex: '1 1 220px' }}>
            <span className="muted">推送通道</span>
            <select
              className="input"
              value={provider}
              disabled={busy}
              onChange={(e) => setProvider(e.currentTarget.value as MobilePushProvider)}
            >
              <option value="bark">{PROVIDER_META.bark.label}</option>
              <option value="ntfy">{PROVIDER_META.ntfy.label}</option>
              <option value="webhook">{PROVIDER_META.webhook.label}</option>
            </select>
          </label>

          <label className="companion-field" style={{ flex: '1 1 200px' }}>
            <span className="muted">触发范围</span>
            <select
              className="input"
              value={triggerScope}
              disabled={busy}
              onChange={(e) => setTriggerScope(e.currentTarget.value as MobilePushTriggerScope)}
            >
              <option value="companion">仅手机伴侣发起（电脑游玩不打扰）</option>
              <option value="all">全部回合（电脑 + 手机）</option>
            </select>
          </label>
        </div>

        <div className="muted" style={{ fontSize: 12, lineHeight: 1.55 }}>
          {meta.hint}
        </div>

        <label className="companion-field" style={{ width: '100%' }}>
          <span className="muted">推送地址（URL）</span>
          <input
            className="input"
            type="text"
            value={endpointUrl}
            placeholder={meta.placeholder}
            disabled={busy}
            onChange={(e) => setEndpointUrl(e.currentTarget.value)}
          />
        </label>

        {provider === 'bark' ? (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <label className="companion-field" style={{ flex: '1 1 200px' }}>
              <span className="muted">Bark 提醒级别</span>
              <select
                className="input"
                value={barkLevel}
                disabled={busy}
                onChange={(e) => setBarkLevel(e.currentTarget.value as MobilePushBarkLevel)}
              >
                <option value="timeSensitive">时效性通知（timeSensitive，推荐）</option>
                <option value="active">普通通知（active）</option>
                <option value="passive">静默通知（passive）</option>
              </select>
            </label>
            <label className="companion-field" style={{ flex: '1 1 160px' }}>
              <span className="muted">通知分组</span>
              <input
                className="input"
                type="text"
                value={barkGroup}
                placeholder="NekoPaper"
                disabled={busy}
                onChange={(e) => setBarkGroup(e.currentTarget.value)}
              />
            </label>
          </div>
        ) : (
          <label className="companion-field" style={{ width: '100%' }}>
            <span className="muted">鉴权 Token（Bearer，可选）</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                type="password"
                value={authTokenDraft}
                placeholder={hasAuthToken ? '已配置（留空保持不变）' : '留空表示无鉴权'}
                disabled={busy}
                onChange={(e) => setAuthTokenDraft(e.currentTarget.value)}
              />
              {hasAuthToken && (
                <button type="button" className="btn btn-xs" disabled={busy} onClick={() => void handleClearToken()}>
                  清除
                </button>
              )}
            </div>
          </label>
        )}

        <label className="companion-field" style={{ width: '100%' }}>
          <span className="muted">点击弹窗回跳地址（可选，绝不附带加密密钥）</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {!clickUrlOverride.trim() && effectiveAutoUrl ? (
              <span className="companion-pill ok">
                自动跟踪中：{effectiveAutoUrl}（换机 / 换 IP 自动更新）
              </span>
            ) : clickUrlOverride.trim() ? (
              <span className="companion-pill muted-pill">已手动固定为下方地址</span>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              type="text"
              style={{ flex: 1 }}
              value={clickUrlOverride}
              placeholder={effectiveAutoUrl ? `留空则自动使用：${effectiveAutoUrl}` : '留空则自动使用当前手机伴侣局域网地址'}
              disabled={busy}
              onChange={(e) => setClickUrlOverride(e.currentTarget.value)}
            />
            {clickUrlOverride.trim() ? (
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy}
                onClick={() => setClickUrlOverride('')}
              >
                切回自动
              </button>
            ) : effectiveAutoUrl ? (
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy}
                onClick={() => setClickUrlOverride(effectiveAutoUrl)}
              >
                填入当前地址
              </button>
            ) : null}
          </div>
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={privacyMode}
              disabled={busy}
              onChange={(e) => setPrivacyMode(e.currentTarget.checked)}
            />
            <span>隐私保护模式（推荐：仅推送角色名与楼层号，绝不外发剧情正文）</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={notifyOnError}
              disabled={busy}
              onChange={(e) => setNotifyOnError(e.currentTarget.checked)}
            />
            <span>生成失败 / 分片核验拦截时也推送提醒</span>
          </label>
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'flex-start' }}>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            disabled={busy}
            onClick={() => void handleSave()}
          >
            {busy ? '处理中...' : '保存推送设置'}
          </button>
          <button
            type="button"
            className="btn btn-xs"
            disabled={busy}
            onClick={() => void handleTest()}
          >
            发送测试通知
          </button>
          {lastSentAt && !lastError && (
            <span className="companion-pill ok">上次推送成功 · {formatTimeShort(lastSentAt)}</span>
          )}
          {lastError && (
            <span className="companion-pill warn" title={lastError}>
              推送异常：{lastError.slice(0, 48)}
            </span>
          )}
        </div>

        {feedback && (
          <div
            className={feedback.kind === 'err' ? 'companion-alert-error' : 'muted'}
            role={feedback.kind === 'err' ? 'alert' : undefined}
            style={{ fontSize: 12 }}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
}
