import { stripThinkingBlocks } from './table-db-engine.js';
import { extractPromotedLoreCodes, extractRecalledChronicleCodes } from './plot-planner.js';
/**
 * Story director (阶段目标生成器) core: scheduling, output parsing and the goal ledger.
 *
 * The director replaces the old per-turn QRF scene planner. Like RUBY's director it runs on a cycle
 * (fixed interval in committed floors, or an adaptive interval the model picks itself) and keeps a
 * persistent product: the goal ledger (long / mid / short term + next step) and the latest directive.
 */
/** Same default cycle as RUBY's director (`cycleLength: 20`). */
export const DEFAULT_DIRECTOR_INTERVAL = 20;
/** Same upper bound as RUBY's aggressive interval range (2..60). */
export const DEFAULT_DIRECTOR_MAX_INTERVAL = 60;
/** Same retry count as RUBY's `retryLimit`. */
export const DEFAULT_DIRECTOR_RETRY_LIMIT = 2;
/** Same default as RUBY's `minSpacing` (0 = no minimum spacing). */
export const DEFAULT_DIRECTOR_MIN_SPACING = 0;
/** Short-term goal stall threshold (floors) before a rewrite is required. */
export const DEFAULT_DIRECTOR_STALL_FLOORS = 40;
const DIRECTOR_HISTORY_MAX = 20;
const RECEIPT_MAX = 12;
const DIRECTOR_BLOCK_RE = /<\s*director\b[^>]*>([\s\S]*?)<\/\s*director\s*>/i;
const PLOT_BLOCK_RE = /<\s*plot\b[^>]*>([\s\S]*?)<\/\s*plot\s*>/i;
/** Lower bound a `minSpacing` setting imposes on the gap between two director runs (0 = none). */
export function directorSpacingFloor(minSpacing) {
    const n = Math.floor(Number(minSpacing) || 0);
    return n >= 2 ? n : 0;
}
/** Normalized goal text for "was it rewritten?" comparisons (case / whitespace / punctuation blind). */
export function normalizeGoalText(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[\s\u3000.,，。;；:：!！?？、'"“”‘’()（）[\]【】<>《》\-—_·~～]+/g, '');
}
export function computeDirectorStall(state, floors, stallFloors) {
    const threshold = Math.max(0, Math.floor(Number(stallFloors) || 0));
    const short = state.goals?.short?.trim() ?? '';
    const goalSetFloor = state.goalSetFloor ?? (state.lastDirectorFloor >= 0 ? state.lastDirectorFloor : state.anchor);
    const floor = Math.max(0, Math.floor(Number(floors) || 0));
    const age = Math.max(0, floor - goalSetFloor);
    const receipts = (state.receipts ?? []).filter((r) => r.floor > goalSetFloor).length;
    const stalled = threshold > 0 && Boolean(short) && age >= threshold;
    return { age, threshold, stalled, receipts, prevShort: short, goalSetFloor };
}
export function createDirectorState(floors) {
    return {
        anchor: Math.max(0, Math.floor(floors)),
        // First run happens as soon as the director is enabled (at the next dispatch).
        nextDirectorFloor: 0,
        lastDirectorFloor: -1,
        history: [],
        updatedAt: new Date().toISOString(),
    };
}
export function ensureDirectorState(state, floors) {
    if (!state)
        return createDirectorState(floors);
    const anchor = Number.isFinite(state.anchor) ? state.anchor : Math.max(0, floors);
    const lastDirectorFloor = Number.isFinite(state.lastDirectorFloor) ? state.lastDirectorFloor : -1;
    const goalSetFloor = Number.isFinite(state.goalSetFloor)
        ? state.goalSetFloor
        : state.goals
            ? lastDirectorFloor >= 0
                ? lastDirectorFloor
                : anchor
            : undefined;
    return {
        ...state,
        anchor,
        nextDirectorFloor: Number.isFinite(state.nextDirectorFloor) ? state.nextDirectorFloor : 0,
        lastDirectorFloor,
        ...(goalSetFloor !== undefined ? { goalSetFloor } : {}),
        history: Array.isArray(state.history) ? state.history : [],
        receipts: Array.isArray(state.receipts) ? state.receipts : [],
        updatedAt: state.updatedAt || new Date().toISOString(),
    };
}
/** True when the director should run at this committed-floor count (and has not run for it yet). */
export function isDirectorDue(state, floors) {
    return floors >= state.nextDirectorFloor && state.lastDirectorFloor !== floors;
}
export function clampDirectorInterval(value, maxInterval, minSpacing = 0) {
    const n = Number(value);
    if (!Number.isFinite(n))
        return undefined;
    const upper = Math.max(2, Math.floor(maxInterval));
    // RUBY's minSpacing: the gap between two director runs never drops below the creator's floor.
    const lower = Math.min(upper, Math.max(2, directorSpacingFloor(minSpacing)));
    return Math.max(lower, Math.min(upper, Math.floor(n)));
}
export function applyDirectorSuccess(state, params) {
    const spacingFloor = directorSpacingFloor(params.minSpacing);
    const fixed = Math.max(1, Math.floor(params.interval) || DEFAULT_DIRECTOR_INTERVAL);
    const adaptiveGap = params.adaptive
        ? clampDirectorInterval(params.nextRefresh, params.maxInterval, params.minSpacing)
        : undefined;
    let gap = adaptiveGap ?? fixed;
    if (spacingFloor > 0 && gap < spacingFloor)
        gap = spacingFloor;
    const history = [
        ...(state.history ?? []),
        {
            floor: params.runFloor,
            ok: true,
            nextRefresh: gap,
            ...(params.warnings && params.warnings.length > 0 ? { warnings: params.warnings } : {}),
        },
    ].slice(-DIRECTOR_HISTORY_MAX);
    // The stall clock restarts only when the short-term goal actually changed (or was set for the first time).
    const newShort = params.goals?.short?.trim() ?? '';
    let goalSetFloor = state.goalSetFloor;
    if (params.goals && newShort) {
        if (normalizeGoalText(newShort) !== normalizeGoalText(state.goals?.short) || goalSetFloor === undefined) {
            goalSetFloor = params.runFloor;
        }
    }
    return {
        ...state,
        lastDirectorFloor: params.runFloor,
        nextDirectorFloor: params.runFloor + gap,
        ...(params.goals ? { goals: params.goals } : {}),
        ...(goalSetFloor !== undefined ? { goalSetFloor } : {}),
        directive: params.directive,
        directiveFloor: params.runFloor,
        // Receipts up to this floor have been reviewed by this run.
        receipts: (state.receipts ?? []).filter((r) => r.floor > params.runFloor),
        history,
        updatedAt: new Date().toISOString(),
    };
}
/**
 * A failed director run: remember the floor so the same floor is not retried in a loop, and keep the
 * schedule untouched — the next floor is due again, which gives the parse failure a natural retry.
 */
export function applyDirectorFailure(state, params) {
    const history = [
        ...(state.history ?? []),
        { floor: params.runFloor, ok: false, reason: params.reason },
    ].slice(-DIRECTOR_HISTORY_MAX);
    return {
        ...state,
        lastDirectorFloor: params.runFloor,
        history,
        updatedAt: new Date().toISOString(),
    };
}
/** Records a writer receipt ("what did this floor advance?"). */
export function appendDirectorReceipt(state, params) {
    const note = String(params.note || '').trim();
    if (!note)
        return state;
    const floor = Math.max(0, Math.floor(params.floor));
    const receipts = [...(state.receipts ?? []).filter((r) => r.floor !== floor), { floor, note }].slice(-RECEIPT_MAX);
    return { ...state, receipts, updatedAt: new Date().toISOString() };
}
/**
 * Floor-shift rule copied from RUBY's director: a deleted floor only shifts a target when it lies
 * before it and no longer exists after the deletion (re-generating the last floor keeps indexes).
 */
export function directorFloorShift(deletedOldIndexes, floor, floorsAfter) {
    if (floor < 0)
        return floor;
    const shifted = deletedOldIndexes.filter((d) => d < floor && d <= floorsAfter).length;
    return floor - shifted;
}
/** Shifts the whole director state after story turns were deleted (rollback). */
export function shiftDirectorStateOnRollback(state, deletedOldIndexes, floorsAfter) {
    if (deletedOldIndexes.length === 0)
        return state;
    const move = (f) => f === undefined ? undefined : directorFloorShift(deletedOldIndexes, f, floorsAfter);
    return {
        ...state,
        anchor: move(state.anchor) ?? state.anchor,
        nextDirectorFloor: move(state.nextDirectorFloor) ?? state.nextDirectorFloor,
        lastDirectorFloor: move(state.lastDirectorFloor) ?? state.lastDirectorFloor,
        directiveFloor: move(state.directiveFloor),
        ...(state.goalSetFloor !== undefined ? { goalSetFloor: move(state.goalSetFloor) } : {}),
        receipts: (state.receipts ?? [])
            .map((r) => ({ ...r, floor: move(r.floor) ?? r.floor }))
            .filter((r) => r.floor >= 0),
        updatedAt: new Date().toISOString(),
    };
}
/** Text block injected into the writer's context every turn (from the ledger the director keeps). */
export function formatDirectorLedgerText(state) {
    const g = state?.goals;
    if (!g)
        return '';
    const lines = ['[Director Ledger]'];
    if (g.long)
        lines.push(`长期目标: ${g.long}`);
    if (g.mid)
        lines.push(`中期目标: ${g.mid}`);
    if (g.short)
        lines.push(`短期目标: ${g.short}`);
    if (g.next)
        lines.push(`下一步: ${g.next}`);
    return lines.length > 1 ? lines.join('\n') : '';
}
function parseDirectorFields(block) {
    const fields = {};
    for (const raw of block.split(/\r?\n/)) {
        const line = raw.replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim();
        const m = /^([^:：]{1,14})\s*[:：]\s*(.*)$/.exec(line);
        if (!m)
            continue;
        const key = m[1].trim();
        const val = m[2].trim();
        if (!key || !val)
            continue;
        fields[key] = fields[key] ? `${fields[key]}\n${val}` : val;
    }
    return fields;
}
function pick(fields, keys) {
    for (const key of keys) {
        const v = fields[key];
        if (v && v.trim())
            return v.trim();
    }
    return '';
}
/**
 * Parses the director output. A `<director>…</director>` block is preferred; a legacy `<plot>…</plot>`
 * block (or plain key: value text) is accepted so older prompts and custom prompts keep working.
 */
export function parseDirectorOutput(rawText, opts) {
    const cleaned = stripThinkingBlocks(String(rawText ?? '')).trim();
    const recalledCodes = opts.enableChronicleRecall ? extractRecalledChronicleCodes(cleaned) : [];
    const promotedLoreCodes = extractPromotedLoreCodes(cleaned);
    if (!cleaned) {
        return {
            ok: false,
            retryable: true,
            reason: '导演输出为空',
            directive: '',
            warnings: [],
            recalledCodes,
            promotedLoreCodes,
        };
    }
    const directorMatch = cleaned.match(DIRECTOR_BLOCK_RE);
    const plotMatch = directorMatch ? null : cleaned.match(PLOT_BLOCK_RE);
    const block = directorMatch
        ? directorMatch[1].trim()
        : plotMatch
            ? plotMatch[1].trim()
            : cleaned;
    const fields = parseDirectorFields(block);
    const phase = pick(fields, ['阶段']);
    const long = pick(fields, ['长期目标', '长期']);
    const mid = pick(fields, ['中期目标', '中期']);
    const short = pick(fields, ['短期目标', '短期']);
    const next = pick(fields, ['下一步', '下一步行动']);
    const advance = pick(fields, ['本轮推进', '推进', '指令']);
    const foreshadow = pick(fields, ['伏笔']);
    const forbid = pick(fields, ['禁则']);
    const nextRefreshRaw = pick(fields, ['下次刷新', '下次刷新间隔', '下次间隔']);
    const hasStructuredDirective = Boolean(advance || foreshadow || forbid);
    const legacyText = plotMatch ? plotMatch[1].trim() : '';
    let directive = '';
    if (hasStructuredDirective) {
        directive = [
            advance ? `【本轮推进】${advance}` : '',
            foreshadow ? `【伏笔】${foreshadow}` : '',
            forbid ? `【禁则】${forbid}` : '',
        ]
            .filter(Boolean)
            .join('\n');
    }
    else if (legacyText) {
        directive = legacyText;
    }
    else if (directorMatch) {
        // A <director> block without 推进 / 伏笔 / 禁则: fall back to 短期目标+下一步 as the directive.
        const fallback = [short ? `【短期目标】${short}` : '', next ? `【下一步】${next}` : ''].filter(Boolean).join('\n');
        directive = fallback;
    }
    if (!directive) {
        return {
            ok: false,
            retryable: true,
            reason: '缺少 <director> 块或其中的「本轮推进」字段',
            directive: '',
            warnings: [],
            recalledCodes,
            promotedLoreCodes,
        };
    }
    const goals = long || mid || short || next ? { long, mid, short, next } : undefined;
    const warnings = [];
    const spacingFloor = directorSpacingFloor(opts.minSpacing);
    const refreshMatch = nextRefreshRaw.match(/\d+/);
    let nextRefresh;
    if (opts.adaptive && refreshMatch) {
        const raw = Number(refreshMatch[0]);
        nextRefresh = clampDirectorInterval(raw, opts.maxInterval ?? DEFAULT_DIRECTOR_MAX_INTERVAL, opts.minSpacing);
        if (nextRefresh !== undefined && spacingFloor > 0 && raw < spacingFloor) {
            // RUBY's minSpacing rule, enforced instead of only warned: the gap never drops below the floor.
            warnings.push(`下次刷新 ${raw} 楼低于最低间隔 ${spacingFloor} 楼，已提升至 ${nextRefresh} 楼（按最低间隔执行）`);
        }
    }
    // Anti-stall rule: a short-term goal that has gone `stall.threshold` floors without a rewrite must be
    // rewritten now; the engine rejects a verbatim repeat (or an omitted goal) as a retryable failure.
    if (opts.stall?.stalled) {
        const newShort = goals?.short?.trim() ?? '';
        const stalledReason = (detail) => `短期目标${detail}已连续 ${opts.stall.age} 楼未改写（停滞阈值 ${opts.stall.threshold} 楼），本轮必须改写短期目标`;
        if (!newShort) {
            return {
                ok: false,
                retryable: true,
                reason: stalledReason('缺省'),
                directive: '',
                warnings,
                recalledCodes,
                promotedLoreCodes,
            };
        }
        if (normalizeGoalText(newShort) === normalizeGoalText(opts.stall.prevShort)) {
            return {
                ok: false,
                retryable: true,
                reason: stalledReason(`「${newShort}」原样重复、`),
                directive: '',
                warnings,
                recalledCodes,
                promotedLoreCodes,
            };
        }
    }
    return {
        ok: true,
        retryable: false,
        ...(phase ? { phase } : {}),
        ...(goals ? { goals } : {}),
        directive,
        ...(nextRefresh !== undefined ? { nextRefresh } : {}),
        warnings,
        recalledCodes,
        promotedLoreCodes,
    };
}
//# sourceMappingURL=story-director.js.map