(() => {
  'use strict';

  if (window.__TAVERN_MODE_C_RELAY_LOADED__) {
    return;
  }
  window.__TAVERN_MODE_C_RELAY_LOADED__ = true;

  const STABILITY_DEBOUNCE_MS = 1200;
  const DEFAULT_REPLY_TIMEOUT_MS = 180000;
  const OBSERVER_FALLBACK_TICK_MS = 400;
  const PROGRESS_THROTTLE_MS = 1200;
  const OWN_SEND_GRACE_MS = 12000;
  const DESYNC_CHECK_DEBOUNCE_MS = 500;

  const DEFAULT_SELECTORS = {
    version: '1.0.0-embedded',
    locales: ['en', 'zh-CN', 'zh-TW'],
    editor: [
      '.ql-editor[contenteditable="true"]',
      'rich-textarea div[contenteditable="true"][role="textbox"]',
      'rich-textarea .ql-editor',
      'div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]'
    ],
    sendButton: [
      'button.send-button:not([disabled])',
      'button[aria-label="Send message"]',
      'button[aria-label*="Send message" i]',
      'button[aria-label*="发送消息" i]',
      'button[aria-label="发送"]',
      'button[aria-label*="傳送訊息" i]',
      'button[aria-label*="傳送" i]',
      'button[data-test-id="send-button"]',
      '.send-button-container button',
      'button.send-button'
    ],
    stopButton: [
      'button[aria-label="Stop response"]',
      'button[aria-label*="Stop response" i]',
      'button[aria-label*="Stop generating" i]',
      'button[aria-label="Stop"]',
      'button[aria-label*="停止回复" i]',
      'button[aria-label*="停止生成" i]',
      'button[aria-label*="停止回答" i]',
      'button[aria-label="停止"]',
      'button[aria-label*="停止回覆" i]',
      'button[data-test-id="stop-button"]',
      'button.stop-button',
      'mat-icon[fonticon="stop"]'
    ],
    newChatButton: [
      'button[aria-label="New chat"]',
      'a[aria-label="New chat"]',
      'button[aria-label*="New chat" i]',
      'a[aria-label*="New chat" i]',
      'button[aria-label*="发起新对话" i]',
      'a[aria-label*="发起新对话" i]',
      'button[aria-label*="新对话" i]',
      'a[aria-label*="新对话" i]',
      'button[aria-label*="發起新對話" i]',
      'a[aria-label*="發起新對話" i]',
      'button[aria-label*="新對話" i]',
      'a[aria-label*="新對話" i]',
      '[data-test-id="new-chat-button"]',
      'side-nav-action-button a[href="/app"]'
    ],
    responseNodes: [
      'model-response message-content .markdown',
      'model-response .markdown',
      'message-content .markdown',
      '[data-message-author-role="model"] .markdown',
      'model-response message-content',
      '[data-message-author-role="model"]',
      'model-response'
    ],
    copyButton: [
      'button[aria-label="Copy"]',
      'button[aria-label*="Copy response" i]',
      'button[aria-label*="Copy" i]',
      'button[aria-label="复制"]',
      'button[aria-label*="复制回答" i]',
      'button[aria-label*="复制" i]',
      'button[aria-label="複製"]',
      'button[aria-label*="複製回覆" i]',
      'button[aria-label*="複製" i]',
      'button[data-test-id="copy-button"]',
      'copy-button button'
    ],
    userMessageNodes: [
      'user-query .query-text',
      'user-query',
      '[data-message-author-role="user"] .query-text',
      '[data-message-author-role="user"]',
      '.user-query-container'
    ],
    authOrCheckBanners: [
      'iframe[src*="recaptcha"]',
      'iframe[src*="challenges.cloudflare.com"]',
      'iframe[src*="hcaptcha.com"]',
      'div.g-recaptcha',
      'div.cf-turnstile',
      '[data-sitekey]',
      'form[action*="signin"]',
      'a[href*="accounts.google.com/ServiceLogin"]',
      'div[role="alert"][class*="error"]',
      'error-banner',
      '.error-banner'
    ],
    textHints: {
      send: ['send message', 'send', 'submit', '发送消息', '发送', '傳送訊息', '傳送'],
      stop: ['stop response', 'stop generating', 'stop', '停止回复', '停止生成', '停止回答', '停止回覆', '停止'],
      newChat: ['new chat', 'start new chat', '发起新对话', '新对话', '新建对话', '發起新對話', '新對話', '開新對話'],
      copy: ['copy response', 'copy', '复制回答', '复制', '複製回覆', '複製'],
      authOrCheck: [
        'verify you are human',
        'unusual traffic',
        'captcha',
        'sign in to continue',
        'sign in',
        'session expired',
        'please reload',
        'something went wrong',
        '人机验证',
        '验证您不是机器人',
        '异常流量',
        '请登录',
        '登录以继续',
        '会话已过期',
        '出了点问题',
        '驗證您不是機器人',
        '異常流量',
        '請登入',
        '登入以繼續',
        '工作階段已過期',
        '發生錯誤'
      ]
    }
  };

  let selectors = structuredCloneSafe(DEFAULT_SELECTORS);
  let lastKnownUrl = location.href;
  let lastObservedUserCount = 0;
  let ownSendExpectedCount = null;
  let ownSendTimer = null;
  let desyncTimer = null;
  let activeWait = null;
  let lastAuthEmitAt = 0;

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function mergeSelectors(raw) {
    if (!raw || typeof raw !== 'object') return structuredCloneSafe(DEFAULT_SELECTORS);
    const merged = structuredCloneSafe(DEFAULT_SELECTORS);
    for (const key of [
      'editor',
      'sendButton',
      'stopButton',
      'newChatButton',
      'responseNodes',
      'copyButton',
      'userMessageNodes',
      'authOrCheckBanners'
    ]) {
      if (Array.isArray(raw[key]) && raw[key].length > 0) {
        merged[key] = raw[key].filter((s) => typeof s === 'string' && s.trim());
      }
    }
    if (raw.textHints && typeof raw.textHints === 'object') {
      for (const key of Object.keys(merged.textHints)) {
        if (Array.isArray(raw.textHints[key]) && raw.textHints[key].length > 0) {
          merged.textHints[key] = raw.textHints[key]
            .filter((s) => typeof s === 'string' && s.trim())
            .map((s) => s.toLowerCase());
        }
      }
    }
    if (typeof raw.version === 'string') merged.version = raw.version;
    if (typeof raw.updatedAt === 'string') merged.updatedAt = raw.updatedAt;
    if (Array.isArray(raw.locales)) merged.locales = raw.locales;
    return merged;
  }

  async function loadSelectors(overrideObj = null) {
    if (overrideObj && typeof overrideObj === 'object') {
      selectors = mergeSelectors(overrideObj);
      return { ok: true, source: 'override', version: selectors.version };
    }
    try {
      const url = chrome.runtime.getURL('selectors.json');
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      selectors = mergeSelectors(json);
      return { ok: true, source: 'selectors.json', version: selectors.version };
    } catch (err) {
      selectors = structuredCloneSafe(DEFAULT_SELECTORS);
      return { ok: false, source: 'embedded_fallback', error: String(err), version: selectors.version };
    }
  }

  function emitEvent(event, payload = {}) {
    try {
      chrome.runtime.sendMessage(
        {
          type: 'ext_event',
          event,
          payload: {
            ...payload,
            url: location.href,
            timestamp: new Date().toISOString()
          }
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // Extension context may be invalidated during reload; fail silently.
    }
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled) return true;
    const ariaDisabled = el.getAttribute('aria-disabled');
    return ariaDisabled === 'true';
  }

  function safeQueryAll(selector, scope = document) {
    try {
      return Array.from(scope.querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  function findFirst(selectorList, options = {}) {
    const { requireVisible = true, scope = document, allowDisabled = true } = options;
    for (const sel of selectorList || []) {
      const nodes = safeQueryAll(sel, scope);
      for (const node of nodes) {
        if (requireVisible && !isVisible(node)) continue;
        if (!allowDisabled && isDisabled(node)) continue;
        return node;
      }
    }
    return null;
  }

  function findAllByFirstMatchingSelector(selectorList, scope = document) {
    for (const sel of selectorList || []) {
      const nodes = safeQueryAll(sel, scope).filter((n) => n.isConnected);
      if (nodes.length > 0) return nodes;
    }
    return [];
  }

  function elementHintText(el) {
    const parts = [
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      el.getAttribute('data-test-id') || '',
      el.textContent || ''
    ];
    return parts.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function findActionByHints(selectorList, hints, options = {}) {
    const { scope = document, requireVisible = true, allowDisabled = true } = options;
    const direct = findFirst(selectorList, { scope, requireVisible, allowDisabled });
    if (direct) {
      return direct.closest('button, a, [role="button"]') || direct;
    }
    if (!Array.isArray(hints) || hints.length === 0) return null;
    const candidates = safeQueryAll('button, [role="button"], a[role="button"], a[href="/app"]', scope);
    for (const el of candidates) {
      if (requireVisible && !isVisible(el)) continue;
      if (!allowDisabled && isDisabled(el)) continue;
      const text = elementHintText(el);
      if (!text) continue;
      if (hints.some((h) => text === h || text.includes(h))) {
        return el;
      }
    }
    return null;
  }

  function findEditor() {
    return findFirst(selectors.editor, { requireVisible: true });
  }

  function findSendButton(allowDisabled = false) {
    return findActionByHints(selectors.sendButton, selectors.textHints.send, { allowDisabled });
  }

  function findStopButton() {
    return findActionByHints(selectors.stopButton, selectors.textHints.stop, { allowDisabled: true });
  }

  function findNewChatButton() {
    return findActionByHints(selectors.newChatButton, selectors.textHints.newChat, { allowDisabled: false });
  }

  function findCopyButton(scope = document) {
    return findActionByHints(selectors.copyButton, selectors.textHints.copy, { scope, allowDisabled: false });
  }

  function getResponseNodes() {
    const nodes = findAllByFirstMatchingSelector(selectors.responseNodes);
    // Deduplicate nested matches if a parent and child both matched.
    return nodes.filter((node) => !nodes.some((other) => other !== node && other.contains(node)));
  }

  function getUserMessageNodes() {
    const nodes = findAllByFirstMatchingSelector(selectors.userMessageNodes);
    return nodes.filter((node) => !nodes.some((other) => other !== node && other.contains(node)));
  }

  function isIgnoredUiNode(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'button' || tag === 'mat-icon') {
      return true;
    }
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (el.classList.contains('sr-only') || el.classList.contains('cdk-visually-hidden')) return true;
    return false;
  }

  function nodeToMarkdown(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue || '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (isIgnoredUiNode(node)) return '';

    const tag = node.tagName.toLowerCase();

    if (tag === 'br') return '\n';
    if (tag === 'hr') return '\n---\n';

    if (tag === 'pre') {
      const codeEl = node.querySelector('code');
      const rawCode = codeEl ? codeEl.textContent || '' : node.textContent || '';
      const cls = codeEl ? codeEl.className || '' : '';
      const langMatch = cls.match(/language-([a-zA-Z0-9_+-]+)/);
      const lang = langMatch ? langMatch[1] : '';
      return `\n\`\`\`${lang}\n${rawCode.replace(/\n$/, '')}\n\`\`\`\n`;
    }

    if (tag === 'code') {
      return `\`${node.textContent || ''}\``;
    }

    const inner = () => Array.from(node.childNodes).map(nodeToMarkdown).join('');

    if (tag === 'h1') return `\n# ${inner().trim()}\n\n`;
    if (tag === 'h2') return `\n## ${inner().trim()}\n\n`;
    if (tag === 'h3') return `\n### ${inner().trim()}\n\n`;
    if (tag === 'h4') return `\n#### ${inner().trim()}\n\n`;
    if (tag === 'h5') return `\n##### ${inner().trim()}\n\n`;
    if (tag === 'h6') return `\n###### ${inner().trim()}\n\n`;

    if (tag === 'strong' || tag === 'b') {
      const t = inner();
      return t.trim() ? `**${t}**` : t;
    }
    if (tag === 'em' || tag === 'i') {
      const t = inner();
      return t.trim() ? `*${t}*` : t;
    }
    if (tag === 'del' || tag === 's') {
      const t = inner();
      return t.trim() ? `~~${t}~~` : t;
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      const label = inner().trim() || href;
      if (!href || href.startsWith('javascript:')) return label;
      return `[${label}](${href})`;
    }
    if (tag === 'blockquote') {
      const lines = inner()
        .trim()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
      return `\n${lines}\n\n`;
    }
    if (tag === 'ul') {
      const items = Array.from(node.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => `- ${nodeToMarkdown(li).trim().replace(/\n+/g, '\n  ')}`)
        .join('\n');
      return `\n${items}\n\n`;
    }
    if (tag === 'ol') {
      const items = Array.from(node.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li, i) => `${i + 1}. ${nodeToMarkdown(li).trim().replace(/\n+/g, '\n   ')}`)
        .join('\n');
      return `\n${items}\n\n`;
    }
    if (tag === 'li') {
      return inner();
    }
    if (tag === 'p') {
      return `${inner().trim()}\n\n`;
    }
    if (tag === 'tr') {
      const cells = Array.from(node.children)
        .filter((c) => c.tagName.toLowerCase() === 'td' || c.tagName.toLowerCase() === 'th')
        .map((c) => nodeToMarkdown(c).replace(/\s+/g, ' ').trim());
      return `| ${cells.join(' | ')} |\n`;
    }
    if (tag === 'table') {
      return `\n${inner()}\n`;
    }

    const content = inner();
    if (tag === 'div' && content.trim() && !content.endsWith('\n')) {
      return `${content}\n`;
    }
    return content;
  }

  function extractResponseText(node) {
    if (!node) return { replyText: '', rawText: '' };
    const rawText = (node.innerText || node.textContent || '').replace(/\r\n/g, '\n').trim();
    const md = nodeToMarkdown(node)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return {
      replyText: md || rawText,
      rawText
    };
  }

  function detectAuthOrCheck() {
    const href = location.href.toLowerCase();
    if (
      href.includes('accounts.google.com') ||
      href.includes('/sorry/') ||
      href.includes('servicelogin') ||
      href.includes('/signin')
    ) {
      return { triggered: true, reason: 'auth_redirect', detail: location.href };
    }

    const matchedBanner = findFirst(selectors.authOrCheckBanners, { requireVisible: true });
    if (matchedBanner) {
      const tag = matchedBanner.tagName.toLowerCase();
      const snippet = (matchedBanner.getAttribute('src') || matchedBanner.textContent || tag)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
      return { triggered: true, reason: tag === 'iframe' ? 'captcha_or_check_iframe' : 'banner_detected', detail: snippet };
    }

    const alertNodes = safeQueryAll('[role="alert"], [role="dialog"], .error-message, .snackbar-container');
    for (const el of alertNodes) {
      if (!isVisible(el)) continue;
      const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const lower = text.toLowerCase();
      const hit = selectors.textHints.authOrCheck.find((h) => lower.includes(h));
      if (hit) {
        return { triggered: true, reason: 'alert_text_match', detail: text.slice(0, 180), matchedHint: hit };
      }
    }

    return { triggered: false };
  }

  function handleAuthCheckIfNeeded(source) {
    const check = detectAuthOrCheck();
    if (!check.triggered) return false;
    const now = Date.now();
    if (activeWait) {
      cancelActiveWait('auth_or_check_required');
    }
    if (now - lastAuthEmitAt > 2500 || source === 'command') {
      lastAuthEmitAt = now;
      emitEvent('auth_or_check_required', {
        source,
        reason: check.reason,
        detail: check.detail || '',
        matchedHint: check.matchedHint || null
      });
    }
    return true;
  }

  function normalizeText(str) {
    return (str || '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  }

  function readEditorText(editor) {
    if (!editor) return '';
    return (editor.innerText || editor.textContent || '').replace(/\u200B/g, '');
  }

  // Strictly DOM-native text injection: zero clipboard touch, zero IME corruption, no window focus steal.
  function injectPromptText(editor, text) {
    const payload = String(text ?? '');
    if (!editor || !editor.isConnected) {
      throw new Error('editor_not_found');
    }

    // Focus element without scrolling or stealing OS window focus.
    editor.focus({ preventScroll: true });

    // Select any existing editor content so insertText cleanly replaces it.
    try {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch {
      // Ignore selection error and fall through to fallback if needed.
    }

    let inserted = false;
    let method = 'execCommand';
    try {
      inserted = document.execCommand('insertText', false, payload);
    } catch {
      inserted = false;
    }

    const expectedPrefix = normalizeText(payload).slice(0, 32);
    const afterExec = normalizeText(readEditorText(editor));

    if (!inserted || (expectedPrefix && !afterExec.includes(expectedPrefix))) {
      method = 'synthetic_input_event';
      editor.textContent = '';
      const lines = payload.replace(/\r\n/g, '\n').split('\n');
      const useParagraphs = editor.classList.contains('ql-editor');
      if (useParagraphs) {
        for (const line of lines) {
          const p = document.createElement('p');
          if (line.length === 0) {
            p.appendChild(document.createElement('br'));
          } else {
            p.textContent = line;
          }
          editor.appendChild(p);
        }
      } else {
        editor.textContent = payload;
      }

      editor.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          inputType: 'insertText',
          data: payload
        })
      );
      editor.dispatchEvent(new Event('change', { bubbles: true }));
    }

    const finalText = normalizeText(readEditorText(editor));
    if (expectedPrefix && !finalText.includes(expectedPrefix)) {
      throw new Error('editor_injection_verification_failed');
    }

    return { ok: true, method, length: payload.length };
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitForSendButtonReady(timeoutMs = 1500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const btn = findSendButton(false);
      if (btn) return btn;
      await delay(100);
    }
    return null;
  }

  function triggerEnterOnEditor(editor) {
    editor.focus({ preventScroll: true });
    const opts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    editor.dispatchEvent(new KeyboardEvent('keydown', opts));
    editor.dispatchEvent(new KeyboardEvent('keypress', opts));
    editor.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function cancelActiveWait(reason = 'canceled') {
    if (!activeWait) return false;
    const wait = activeWait;
    activeWait = null;
    wait.cancel(reason);
    return true;
  }

  function startReplyWait({ commandId, turnNonce, previousCount, previousLastText, timeoutMs = DEFAULT_REPLY_TIMEOUT_MS }) {
    cancelActiveWait('superseded');

    const startedAt = Date.now();
    let settled = false;
    let sawStop = false;
    let sawReplyChange = false;
    let lastText = '';
    let lastRawText = '';
    let lastChangeAt = startedAt;
    let lastProgressAt = 0;
    let stabilityTimer = null;
    let intervalTimer = null;
    let observer = null;

    const cleanup = () => {
      if (stabilityTimer) {
        clearTimeout(stabilityTimer);
        stabilityTimer = null;
      }
      if (intervalTimer) {
        clearInterval(intervalTimer);
        intervalTimer = null;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (activeWait && activeWait.turnNonce === turnNonce && activeWait.commandId === commandId) {
        activeWait = null;
      }
    };

    const finishSuccess = (replyText, rawText, responseCount) => {
      if (settled) return;
      settled = true;
      cleanup();
      syncUserCountBaseline();
      emitEvent('reply_ready', {
        commandId,
        turnNonce,
        replyText,
        rawText,
        source: 'dom_observer',
        sawStop,
        responseCount,
        elapsedMs: Date.now() - startedAt
      });
    };

    const finishError = (code, message) => {
      if (settled) return;
      settled = true;
      cleanup();
      emitEvent('reply_error', {
        commandId,
        turnNonce,
        code,
        message,
        sawStop,
        elapsedMs: Date.now() - startedAt
      });
    };

    const scheduleStabilityCheck = () => {
      if (stabilityTimer) clearTimeout(stabilityTimer);
      stabilityTimer = setTimeout(() => {
        if (settled) return;
        evaluate();
      }, STABILITY_DEBOUNCE_MS + 30);
    };

    const evaluate = () => {
      if (settled) return;

      if (handleAuthCheckIfNeeded('reply_observer')) {
        return;
      }

      const elapsed = Date.now() - startedAt;
      if (elapsed > timeoutMs) {
        if (sawReplyChange && lastText) {
          finishSuccess(lastText, lastRawText, getResponseNodes().length);
        } else {
          finishError('reply_timeout', `Timed out after ${timeoutMs}ms waiting for Gemini response.`);
        }
        return;
      }

      const stopVisible = Boolean(findStopButton());
      if (stopVisible) {
        sawStop = true;
      }

      const nodes = getResponseNodes();
      const count = nodes.length;
      const lastNode = count > 0 ? nodes[count - 1] : null;
      const extracted = lastNode ? extractResponseText(lastNode) : { replyText: '', rawText: '' };

      const hasNewResponseNode = count > previousCount;
      const hasChangedLastText =
        extracted.replyText.length > 0 && extracted.replyText !== previousLastText;

      if ((hasNewResponseNode && extracted.replyText.length > 0) || hasChangedLastText) {
        sawReplyChange = true;
      }

      if (sawReplyChange && extracted.replyText !== lastText) {
        lastText = extracted.replyText;
        lastRawText = extracted.rawText;
        lastChangeAt = Date.now();
        scheduleStabilityCheck();

        if (Date.now() - lastProgressAt >= PROGRESS_THROTTLE_MS) {
          lastProgressAt = Date.now();
          emitEvent('reply_progress', {
            commandId,
            turnNonce,
            chars: lastText.length,
            sawStop,
            generating: stopVisible,
            elapsedMs: elapsed
          });
        }
      }

      const stableMs = Date.now() - lastChangeAt;
      if (sawReplyChange && lastText.length > 0 && !stopVisible && stableMs >= STABILITY_DEBOUNCE_MS) {
        finishSuccess(lastText, lastRawText, count);
      }
    };

    observer = new MutationObserver(() => {
      evaluate();
    });
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    intervalTimer = setInterval(evaluate, OBSERVER_FALLBACK_TICK_MS);

    activeWait = {
      commandId,
      turnNonce,
      cancel(reason) {
        if (settled) return;
        settled = true;
        cleanup();
        if (reason !== 'auth_or_check_required' && reason !== 'superseded') {
          emitEvent('reply_canceled', {
            commandId,
            turnNonce,
            reason,
            elapsedMs: Date.now() - startedAt
          });
        }
      }
    };

    evaluate();
  }

  function syncUserCountBaseline() {
    const count = getUserMessageNodes().length;
    lastObservedUserCount = count;
    if (ownSendExpectedCount !== null && count >= ownSendExpectedCount) {
      ownSendExpectedCount = null;
      if (ownSendTimer) {
        clearTimeout(ownSendTimer);
        ownSendTimer = null;
      }
    }
  }

  function markOwnSendPending(previousUserCount) {
    ownSendExpectedCount = previousUserCount + 1;
    if (ownSendTimer) clearTimeout(ownSendTimer);
    ownSendTimer = setTimeout(() => {
      ownSendExpectedCount = null;
      ownSendTimer = null;
      lastObservedUserCount = getUserMessageNodes().length;
    }, OWN_SEND_GRACE_MS);
  }

  function checkUserBypassDesync() {
    if (location.href !== lastKnownUrl) {
      lastKnownUrl = location.href;
      ownSendExpectedCount = null;
      if (ownSendTimer) {
        clearTimeout(ownSendTimer);
        ownSendTimer = null;
      }
      lastObservedUserCount = getUserMessageNodes().length;
      return;
    }

    const userNodes = getUserMessageNodes();
    const count = userNodes.length;

    if (count < lastObservedUserCount) {
      // Conversation switched or reset to a new chat.
      lastObservedUserCount = count;
      return;
    }

    if (count === lastObservedUserCount) return;

    if (ownSendExpectedCount !== null && count <= ownSendExpectedCount) {
      lastObservedUserCount = count;
      if (count >= ownSendExpectedCount) {
        ownSendExpectedCount = null;
        if (ownSendTimer) {
          clearTimeout(ownSendTimer);
          ownSendTimer = null;
        }
      }
      return;
    }

    const previousCount = lastObservedUserCount;
    lastObservedUserCount = count;
    const latestNode = userNodes[userNodes.length - 1];
    const latestUserText = latestNode ? (latestNode.innerText || latestNode.textContent || '').trim() : '';

    emitEvent('desync', {
      type: 'user_bypassed_companion',
      previousCount,
      currentCount: count,
      latestUserText: latestUserText.slice(0, 500)
    });
  }

  function startGlobalWatcher() {
    lastObservedUserCount = getUserMessageNodes().length;
    if (!document.body) return;

    const watcher = new MutationObserver(() => {
      if (desyncTimer) clearTimeout(desyncTimer);
      desyncTimer = setTimeout(() => {
        checkUserBypassDesync();
        if (!activeWait) {
          handleAuthCheckIfNeeded('watcher');
        }
      }, DESYNC_CHECK_DEBOUNCE_MS);
    });

    watcher.observe(document.body, { childList: true, subtree: true });
  }

  function runProbe() {
    const editor = findEditor();
    const sendBtn = findSendButton(true);
    const stopBtn = findStopButton();
    const newChatBtn = findNewChatButton();
    const copyBtn = findCopyButton();
    const responseNodes = getResponseNodes();
    const userNodes = getUserMessageNodes();
    const authCheck = detectAuthOrCheck();

    return {
      ok: true,
      url: location.href,
      title: document.title,
      selectorVersion: selectors.version,
      elements: {
        editor: Boolean(editor),
        sendButton: Boolean(sendBtn),
        sendButtonEnabled: sendBtn ? !isDisabled(sendBtn) : false,
        stopButton: Boolean(stopBtn),
        newChatButton: Boolean(newChatBtn),
        copyButton: Boolean(copyBtn)
      },
      counts: {
        responses: responseNodes.length,
        userMessages: userNodes.length,
        lastObservedUserCount
      },
      authOrCheck: authCheck,
      waitingForReply: Boolean(activeWait)
    };
  }

  function getLatestReply() {
    const nodes = getResponseNodes();
    if (nodes.length === 0) {
      return { ok: false, error: 'no_response_found', responseCount: 0, replyText: '', rawText: '' };
    }
    const last = nodes[nodes.length - 1];
    const { replyText, rawText } = extractResponseText(last);
    return {
      ok: Boolean(replyText),
      responseCount: nodes.length,
      replyText,
      rawText,
      generating: Boolean(findStopButton()),
      url: location.href
    };
  }

  async function handleNewChat() {
    if (handleAuthCheckIfNeeded('command')) {
      return { ok: false, error: 'auth_or_check_required' };
    }
    cancelActiveWait('new_chat');
    const btn = findNewChatButton();
    if (!btn) {
      return { ok: false, error: 'new_chat_button_not_found' };
    }
    btn.click();
    await delay(500);
    lastKnownUrl = location.href;
    ownSendExpectedCount = null;
    if (ownSendTimer) {
      clearTimeout(ownSendTimer);
      ownSendTimer = null;
    }
    lastObservedUserCount = getUserMessageNodes().length;
    return {
      ok: true,
      url: location.href,
      userCount: lastObservedUserCount,
      responseCount: getResponseNodes().length
    };
  }

  function handleStopGeneration() {
    const canceledWait = cancelActiveWait('stop_generation');
    const btn = findStopButton();
    if (btn) {
      btn.click();
      return { ok: true, clickedStop: true, canceledWait };
    }
    return { ok: true, clickedStop: false, canceledWait };
  }

  async function handleSendPrompt(msg) {
    if (handleAuthCheckIfNeeded('command')) {
      return { ok: false, error: 'auth_or_check_required' };
    }

    const promptText = msg.prompt ?? msg.text ?? '';
    if (!String(promptText).trim()) {
      return { ok: false, error: 'empty_prompt' };
    }

    const commandId = msg.commandId || null;
    const turnNonce = msg.turnNonce || null;
    const timeoutMs = Number(msg.timeoutMs) > 0 ? Number(msg.timeoutMs) : DEFAULT_REPLY_TIMEOUT_MS;

    const editor = findEditor();
    if (!editor) {
      return { ok: false, error: 'editor_not_found' };
    }

    const existingResponses = getResponseNodes();
    const previousCount = existingResponses.length;
    const previousLastText =
      previousCount > 0 ? extractResponseText(existingResponses[previousCount - 1]).replyText : '';
    const previousUserCount = getUserMessageNodes().length;

    let injection;
    try {
      injection = injectPromptText(editor, promptText);
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }

    markOwnSendPending(previousUserCount);

    let sendMethod = 'button_click';
    const sendBtn = await waitForSendButtonReady(1500);
    if (sendBtn) {
      sendBtn.click();
    } else {
      sendMethod = 'enter_key_fallback';
      triggerEnterOnEditor(editor);
    }

    startReplyWait({
      commandId,
      turnNonce,
      previousCount,
      previousLastText,
      timeoutMs
    });

    return {
      ok: true,
      status: 'dispatched',
      commandId,
      turnNonce,
      injectionMethod: injection.method,
      sendMethod,
      promptChars: injection.length
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    const cmd = message.command || message.type;

    const run = async () => {
      switch (cmd) {
        case 'probe':
          return runProbe();
        case 'test_check': {
          const authCheck = detectAuthOrCheck();
          return {
            ok: !authCheck.triggered,
            url: location.href,
            title: document.title,
            editorFound: Boolean(findEditor()),
            authOrCheck: authCheck,
            selectorVersion: selectors.version
          };
        }
        case 'get_latest_reply': {
          const latest = getLatestReply();
          if (message.emit && latest.ok) {
            emitEvent('latest_reply', {
              commandId: message.commandId || null,
              turnNonce: message.turnNonce || null,
              replyText: latest.replyText,
              rawText: latest.rawText,
              responseCount: latest.responseCount,
              source: 'manual_import'
            });
          }
          return latest;
        }
        case 'new_chat':
          return handleNewChat();
        case 'stop_generation':
          return handleStopGeneration();
        case 'send_prompt':
          return handleSendPrompt(message);
        case 'reload_selectors':
          return loadSelectors(message.selectors || null);
        default:
          return { ok: false, error: `unknown_command:${String(cmd)}` };
      }
    };

    run()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));

    return true;
  });

  // Boot: load selectors.json, then start passive desync + auth watcher.
  loadSelectors().finally(() => {
    startGlobalWatcher();
  });
})();
