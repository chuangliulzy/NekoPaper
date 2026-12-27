/**
 * Span-based read-only scanner for locating protected regions (CoT blocks,
 * fenced/inline code, HTML/SVG documents) and removing non-overlapping spans
 * without magic sentinel placeholders.
 */
const COT_BLOCK_RE = /<((?:[a-z0-9_-]*(?:think|thought|reason|scratchpad)[a-z0-9_-]*)|cot|report_nya)(~?)(?:\s[^>]*)?>[\s\S]*?<\/\1~?>/gi;
/**
 * Merges unsorted or overlapping half-open intervals `[start, end)` into
 * ascending, disjoint spans.
 */
export function mergeSpans(spans) {
    // Filter first so a single inverted/degenerate span can never reach `blankSpans`,
    // where `' '.repeat(negative)` would throw a RangeError and kill floor rendering.
    const valid = spans.filter((s) => s.end > s.start);
    if (valid.length === 0)
        return [];
    if (valid.length === 1)
        return [{ ...valid[0] }];
    const sorted = valid.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [{ ...sorted[0] }];
    for (let i = 1; i < sorted.length; i++) {
        const cur = sorted[i];
        const prev = merged[merged.length - 1];
        if (cur.start <= prev.end) {
            if (cur.end > prev.end)
                prev.end = cur.end;
        }
        else {
            merged.push({ ...cur });
        }
    }
    return merged;
}
/**
 * Binary-searches merged disjoint spans to check whether `offset` falls inside any span.
 */
export function isOffsetInSpans(offset, merged) {
    let lo = 0;
    let hi = merged.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const span = merged[mid];
        if (offset < span.start) {
            hi = mid - 1;
        }
        else if (offset >= span.end) {
            lo = mid + 1;
        }
        else {
            return true;
        }
    }
    return false;
}
/**
 * Removes all given spans from `text` in a single linear pass.
 */
export function removeSpans(text, spans) {
    const merged = mergeSpans(spans);
    if (merged.length === 0)
        return text;
    const parts = [];
    let cursor = 0;
    for (const span of merged) {
        if (span.start > cursor) {
            parts.push(text.slice(cursor, span.start));
        }
        cursor = Math.max(cursor, span.end);
    }
    if (cursor < text.length) {
        parts.push(text.slice(cursor));
    }
    return parts.join('');
}
/**
 * Replaces every protected span with spaces of identical length so downstream
 * regexes preserve 1:1 character offsets with the original string.
 */
export function blankSpans(text, spans) {
    const merged = mergeSpans(spans);
    if (merged.length === 0)
        return text;
    const parts = [];
    let cursor = 0;
    for (const span of merged) {
        if (span.start > cursor) {
            parts.push(text.slice(cursor, span.start));
        }
        const len = span.end - span.start;
        if (len > 0)
            parts.push(' '.repeat(len));
        cursor = span.end;
    }
    if (cursor < text.length) {
        parts.push(text.slice(cursor));
    }
    return parts.join('');
}
/**
 * Finds all protected `[start, end)` intervals in `text` according to `opts`.
 */
export function findProtectedSpans(text, opts) {
    if (!text)
        return [];
    const rawSpans = [];
    if (opts.cotBlocks) {
        COT_BLOCK_RE.lastIndex = 0;
        let m;
        while ((m = COT_BLOCK_RE.exec(text)) !== null) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length });
        }
    }
    if (opts.htmlDocs) {
        const docRe = /<!doctype\s+html[\s\S]*?<\/html>|<html\b[\s\S]*?<\/html>|<style\b[\s\S]*?<\/style>|<script\b[\s\S]*?<\/script>/gi;
        let m;
        while ((m = docRe.exec(text)) !== null) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length });
        }
    }
    if (opts.svgBlocks) {
        const svgRe = /<svg\b[\s\S]*?<\/svg>/gi;
        let m;
        while ((m = svgRe.exec(text)) !== null) {
            rawSpans.push({ start: m.index, end: m.index + m[0].length });
        }
    }
    if (opts.fencedCode) {
        const fenceRe = /(^|\r?\n)([ \t]*)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2\3[ \t]*(?=\r?\n|$)|(`{3,}|~{3,})[\s\S]*?\4/g;
        let m;
        while ((m = fenceRe.exec(text)) !== null) {
            const full = m[0];
            const start = m.index + (m[1] ? m[1].length : 0);
            const blockText = text.slice(start, m.index + full.length);
            if (opts.allowFencedIf && opts.allowFencedIf(blockText)) {
                continue;
            }
            rawSpans.push({ start, end: m.index + full.length });
        }
    }
    if (opts.inlineCode) {
        const preMerged = mergeSpans(rawSpans);
        const inlineRe = /`[^`\r\n]{1,160}`/g;
        let m;
        while ((m = inlineRe.exec(text)) !== null) {
            if (!isOffsetInSpans(m.index, preMerged)) {
                rawSpans.push({ start: m.index, end: m.index + m[0].length });
            }
        }
    }
    return mergeSpans(rawSpans);
}
/**
 * Locates all top-level spans of an arbitrarily nested tag pair (e.g. `<details>...</details>`)
 * using a linear depth counter instead of fixed-round regex passes.
 */
export function findNestedTagSpans(text, tagName) {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokenRe = new RegExp(`<(\\/)?${escaped}(?=[\\s/>])[^>]*>`, 'gi');
    const spans = [];
    let depth = 0;
    let outerStart = -1;
    let m;
    while ((m = tokenRe.exec(text)) !== null) {
        const isClose = Boolean(m[1]);
        if (!isClose) {
            if (/\/>\s*$/.test(m[0]))
                continue;
            if (depth === 0)
                outerStart = m.index;
            depth += 1;
        }
        else if (depth > 0) {
            depth -= 1;
            if (depth === 0 && outerStart !== -1) {
                spans.push({ start: outerStart, end: m.index + m[0].length });
                outerStart = -1;
            }
        }
    }
    return spans;
}
//# sourceMappingURL=text-ranges.js.map