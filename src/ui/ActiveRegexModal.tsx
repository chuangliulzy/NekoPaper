import React, { useEffect, useMemo, useState } from 'react';
import type { RegexScript } from '../core/types';
import type { RegexSummary } from './RegexManager';
import { RegexRuleEditor, type RegexRulePatch } from './RegexRuleEditor';

export type ActiveRegexScope = 'global' | 'preset' | 'card';

export interface ActiveRegexGroup {
  scope: ActiveRegexScope;
  label: string;
  targetId?: string;
  revision?: string;
  rules: RegexSummary[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  enableRegexBeautify: boolean;
  onToggleMasterBeautify: (enabled: boolean) => void;
  busy: boolean;
  groups: ActiveRegexGroup[];
  onToggleRule: (
    scope: ActiveRegexScope,
    targetId: string | undefined,
    revision: string | undefined,
    index: number,
    disabled: boolean,
  ) => void;
  onBatchToggle: (
    scope: ActiveRegexScope | 'all',
    targetId: string | undefined,
    disabled: boolean,
  ) => void;
  loadRule: (
    target: { scope: ActiveRegexScope; targetId?: string },
    index: number,
    revision: string,
  ) => Promise<RegexScript>;
  saveRule: (
    target: { scope: ActiveRegexScope; targetId?: string },
    index: number,
    revision: string,
    patch: RegexRulePatch,
  ) => Promise<void>;
}

type StatusFilter = 'all' | 'enabled' | 'disabled';
type ScopeFilter = 'all' | ActiveRegexScope;

export function ActiveRegexModal({
  open,
  onClose,
  enableRegexBeautify,
  onToggleMasterBeautify,
  busy,
  groups,
  onToggleRule,
  onBatchToggle,
  loadRule,
  saveRule,
}: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [editing, setEditing] = useState<{
    scope: ActiveRegexScope;
    targetId?: string;
    index: number;
    title: string;
    revision: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, editing, onClose]);

  const stats = useMemo(() => {
    let total = 0;
    let enabled = 0;
    for (const group of groups) {
      for (const rule of group.rules) {
        if (rule.isSectionHeader) continue;
        total += 1;
        if (!rule.disabled) enabled += 1;
      }
    }
    return { total, enabled };
  }, [groups]);

  if (!open) return null;

  const trimmedQuery = query.trim().toLowerCase();
  const isFiltering = Boolean(trimmedQuery) || statusFilter !== 'all';

  const visibleGroups = groups.filter(
    (g) => scopeFilter === 'all' || g.scope === scopeFilter,
  );

  const editingGroup = editing
    ? groups.find((g) => g.scope === editing.scope && g.targetId === editing.targetId)
    : undefined;

  return (
    <div
      className="active-regex-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !editing) onClose();
      }}
    >
      <div
        className="active-regex-modal"
        role="dialog"
        aria-modal="true"
        aria-label="当前生效正则管理"
      >
        <div className="active-regex-header">
          <div className="active-regex-title-wrap">
            <strong>当前生效正则管理</strong>
            <span className="badge">
              {stats.enabled} / {stats.total} 条启用
            </span>
          </div>
          <button
            type="button"
            className="btn btn-xs"
            onClick={onClose}
            aria-label="关闭正则管理窗口"
          >
            ✕
          </button>
        </div>

        <div className="active-regex-master">
          <label className="active-regex-master-toggle">
            <span className="st-switch">
              <input
                type="checkbox"
                checked={enableRegexBeautify}
                onChange={(e) => onToggleMasterBeautify(e.currentTarget.checked)}
              />
              <span className="st-slider" />
            </span>
            <span>
              <strong>正则美化渲染总开关</strong>
              <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                关闭仅临时暂停前端正则渲染，不改变各条规则原本的勾选状态
              </span>
            </span>
          </label>
          <div className="active-regex-batch-btns">
            <button
              type="button"
              className="btn btn-xs"
              disabled={busy || stats.enabled === 0}
              onClick={() => onBatchToggle('all', undefined, true)}
            >
              全部关闭
            </button>
            <button
              type="button"
              className="btn btn-xs"
              disabled={busy || stats.total === 0 || stats.enabled === stats.total}
              onClick={() => onBatchToggle('all', undefined, false)}
            >
              全部开启
            </button>
          </div>
        </div>

        <div className="active-regex-filters">
          <input
            type="search"
            className="input active-regex-search"
            placeholder="搜索规则名称..."
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <div className="active-regex-pill-row">
            {([
              ['all', '全部'],
              ['enabled', '已启用'],
              ['disabled', '已关闭'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`btn btn-xs${statusFilter === key ? ' btn-primary' : ''}`}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="active-regex-pill-row">
            {([
              ['all', '全部来源'],
              ['global', '全局'],
              ['preset', '预设'],
              ['card', '角色卡'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`btn btn-xs${scopeFilter === key ? ' btn-primary' : ''}`}
                onClick={() => setScopeFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="active-regex-body">
          {visibleGroups.map((group) => {
            const groupRules = group.rules.filter((r) => !r.isSectionHeader);
            const groupEnabled = groupRules.filter((r) => !r.disabled).length;
            const filteredRules = group.rules.filter((rule) => {
              if (rule.isSectionHeader) return !isFiltering;
              if (statusFilter === 'enabled' && rule.disabled) return false;
              if (statusFilter === 'disabled' && !rule.disabled) return false;
              if (trimmedQuery && !(rule.scriptName || '').toLowerCase().includes(trimmedQuery)) {
                return false;
              }
              return true;
            });

            return (
              <section key={`${group.scope}:${group.targetId ?? ''}`} className="active-regex-group">
                <div className="active-regex-group-head">
                  <div className="active-regex-group-title">
                    <strong>{group.label}</strong>
                    <span className="muted">
                      {groupEnabled}/{groupRules.length}
                    </span>
                  </div>
                  <div className="active-regex-batch-btns">
                    <button
                      type="button"
                      className="btn btn-xs"
                      disabled={busy || groupEnabled === 0}
                      onClick={() => onBatchToggle(group.scope, group.targetId, true)}
                    >
                      本组全关
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      disabled={busy || groupRules.length === 0 || groupEnabled === groupRules.length}
                      onClick={() => onBatchToggle(group.scope, group.targetId, false)}
                    >
                      本组全开
                    </button>
                  </div>
                </div>

                {groupRules.length === 0 ? (
                  <div className="muted active-regex-empty">暂无正则规则。</div>
                ) : filteredRules.length === 0 ? (
                  <div className="muted active-regex-empty">没有匹配的规则。</div>
                ) : (
                  <div className="st-prompt-list">
                    {filteredRules.map((rule) => {
                      const mode = rule.markdownOnly && !rule.promptOnly
                        ? '仅显示'
                        : rule.promptOnly && !rule.markdownOnly
                          ? '仅注入'
                          : '双向';
                      const hasDepth = rule.minDepth !== null || rule.maxDepth !== null;
                      return (
                        <div
                          key={rule.index}
                          className={`st-prompt-row regex-rule-row${
                            rule.isSectionHeader
                              ? ' regex-section-row'
                              : rule.disabled
                                ? ' disabled'
                                : ''
                          }`}
                        >
                          <div className="st-prompt-left">
                            {!rule.isSectionHeader && (
                              <span className="st-star" aria-hidden="true">⌘</span>
                            )}
                            <span className="st-prompt-name" title={rule.scriptName}>
                              {rule.scriptName}
                            </span>
                            {!rule.isSectionHeader && (
                              <>
                                <span className="badge">{mode}</span>
                                {hasDepth && (
                                  <span className="badge">
                                    深度 {rule.minDepth ?? 0}~{rule.maxDepth ?? '∞'}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                          {!rule.isSectionHeader && (
                            <div className="st-prompt-right">
                              <label className="st-switch">
                                <input
                                  type="checkbox"
                                  aria-label={`启用 ${rule.scriptName}`}
                                  checked={!rule.disabled}
                                  disabled={busy || !group.revision}
                                  onChange={(event) =>
                                    onToggleRule(
                                      group.scope,
                                      group.targetId,
                                      group.revision,
                                      rule.index,
                                      !event.currentTarget.checked,
                                    )
                                  }
                                />
                                <span className="st-slider" />
                              </label>
                              <button
                                type="button"
                                className="btn btn-xs"
                                disabled={busy || !group.revision}
                                onClick={() => {
                                  if (group.revision) {
                                    setEditing({
                                      scope: group.scope,
                                      targetId: group.targetId,
                                      index: rule.index,
                                      title: rule.scriptName || `正则 #${rule.index + 1}`,
                                      revision: group.revision,
                                    });
                                  }
                                }}
                              >
                                编辑
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>

      {editing && (
        <RegexRuleEditor
          index={editing.index}
          revision={editing.revision}
          currentRevision={editingGroup?.revision}
          title={editing.title}
          disabled={busy}
          loadRule={(idx, rev) =>
            loadRule({ scope: editing.scope, targetId: editing.targetId }, idx, rev)
          }
          saveRule={(idx, rev, patch) =>
            saveRule({ scope: editing.scope, targetId: editing.targetId }, idx, rev, patch)
          }
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
