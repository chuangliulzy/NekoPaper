import { extractMemorySummary } from './memory-engine.js';
function readUserName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    return name || undefined;
}
const DEFAULT_MAX_BYTES = 128 * 1024 * 1024;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function sanitizePlainObject(value) {
    if (Array.isArray(value)) {
        return value.map((item) => sanitizePlainObject(item));
    }
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (UNSAFE_KEYS.has(k))
                continue;
            out[k] = sanitizePlainObject(v);
        }
        return out;
    }
    return value;
}
function normalizeGreetingText(text) {
    return text.replace(/\r\n/g, '\n').trim();
}
function greetingsMatch(a, b) {
    const na = normalizeGreetingText(a);
    const nb = normalizeGreetingText(b);
    if (!na || !nb)
        return false;
    if (na === nb)
        return true;
    // Tolerate minor macro / variable substitutions near the tail while requiring strong prefix match
    const prefixLen = Math.min(80, Math.min(na.length, nb.length));
    return prefixLen >= 24 && na.slice(0, prefixLen) === nb.slice(0, prefixLen);
}
function resolveOpeningGreetingIndex(msg, greetings) {
    if (!greetings || greetings.length === 0)
        return undefined;
    const mes = typeof msg.mes === 'string' ? msg.mes : '';
    const swipeId = typeof msg.swipe_id === 'number' && Number.isInteger(msg.swipe_id) ? msg.swipe_id : undefined;
    if (swipeId !== undefined && swipeId >= 0 && swipeId < greetings.length) {
        if (greetingsMatch(mes, greetings[swipeId])) {
            return swipeId;
        }
    }
    for (let i = 0; i < greetings.length; i += 1) {
        if (greetingsMatch(mes, greetings[i])) {
            return i;
        }
    }
    return undefined;
}
function extractStatData(msg) {
    const swipeId = typeof msg.swipe_id === 'number' && Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
    let candidate;
    if (Array.isArray(msg.variables)) {
        const slot = msg.variables[swipeId] ?? msg.variables[0];
        if (slot && typeof slot === 'object' && !Array.isArray(slot)) {
            candidate = slot.stat_data;
        }
    }
    else if (msg.extra && typeof msg.extra === 'object' && !Array.isArray(msg.extra)) {
        const extraVars = msg.extra.variables;
        if (extraVars && typeof extraVars === 'object' && !Array.isArray(extraVars)) {
            candidate = extraVars.stat_data;
        }
    }
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        const clean = sanitizePlainObject(candidate);
        if (Object.keys(clean).length > 0) {
            return clean;
        }
    }
    return undefined;
}
function extractReasoning(msg) {
    if (!msg.extra || typeof msg.extra !== 'object' || Array.isArray(msg.extra)) {
        return undefined;
    }
    const reasoning = msg.extra.reasoning;
    if (typeof reasoning === 'string' && reasoning.trim()) {
        return reasoning;
    }
    return undefined;
}
function parseIsoTimestamp(raw, fallbackMs) {
    if (typeof raw === 'string' && raw.trim()) {
        const d = new Date(raw);
        if (!Number.isNaN(d.getTime())) {
            return d.toISOString();
        }
    }
    else if (typeof raw === 'number' && Number.isFinite(raw)) {
        const d = new Date(raw);
        if (!Number.isNaN(d.getTime())) {
            return d.toISOString();
        }
    }
    return new Date(fallbackMs).toISOString();
}
function isMetadataHeaderLine(obj) {
    if (typeof obj.mes === 'string')
        return false;
    return ('chat_metadata' in obj ||
        'user_name' in obj ||
        'character_name' in obj ||
        'create_date' in obj);
}
/**
 * Parses a SillyTavern `.jsonl` chat export into TavernInAGY `StoryTurn[]`,
 * deduplicating the opening greeting (#0) when it matches the active card's greetings
 * and preserving per-floor MVU `stat_data` snapshots and native reasoning blocks.
 */
export function parseSillyTavernChatJsonl(rawText, options = {}) {
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!rawText || !rawText.trim()) {
        throw new Error('Chat history file is empty.');
    }
    const byteLength = Buffer.byteLength(rawText, 'utf8');
    if (byteLength > maxBytes) {
        throw new Error(`Chat history file exceeds size limit (${Math.round(maxBytes / (1024 * 1024))} MiB).`);
    }
    const rawLines = rawText.split(/\r?\n/);
    const parsedObjects = [];
    let skippedInvalidLines = 0;
    for (const line of rawLines) {
        const trimmed = line.trim();
        if (!trimmed)
            continue;
        try {
            const obj = JSON.parse(trimmed);
            if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsedObjects.push(obj);
            }
            else {
                skippedInvalidLines += 1;
            }
        }
        catch {
            skippedInvalidLines += 1;
        }
    }
    if (parsedObjects.length === 0) {
        throw new Error('No valid JSONL records found. Please select a SillyTavern .jsonl chat export.');
    }
    let cursor = 0;
    let characterName;
    let userName;
    let chatVariables;
    if (isMetadataHeaderLine(parsedObjects[0])) {
        const meta = parsedObjects[0];
        if (typeof meta.character_name === 'string' && meta.character_name && meta.character_name !== 'unused') {
            characterName = meta.character_name;
        }
        const headerName = readUserName(meta.user_name);
        userName = headerName === 'unused' ? undefined : headerName;
        if (meta.chat_metadata && typeof meta.chat_metadata === 'object' && !Array.isArray(meta.chat_metadata)) {
            const rawVars = meta.chat_metadata.variables;
            if (rawVars && typeof rawVars === 'object' && !Array.isArray(rawVars)) {
                const clean = sanitizePlainObject(rawVars);
                if (Object.keys(clean).length > 0)
                    chatVariables = clean;
            }
        }
        cursor = 1;
    }
    const messages = [];
    let skippedSystemCount = 0;
    for (let i = cursor; i < parsedObjects.length; i += 1) {
        const item = parsedObjects[i];
        if (typeof item.mes !== 'string') {
            skippedInvalidLines += 1;
            continue;
        }
        if (item.is_system === true) {
            skippedSystemCount += 1;
            continue;
        }
        messages.push(item);
    }
    if (messages.length === 0) {
        throw new Error('No chat messages found in this SillyTavern JSONL file.');
    }
    let greetingIndex;
    let msgStart = 0;
    if (messages[0].is_user !== true) {
        const matchedGreeting = resolveOpeningGreetingIndex(messages[0], options.greetings);
        if (matchedGreeting !== undefined) {
            greetingIndex = matchedGreeting;
            msgStart = 1;
        }
    }
    const turns = [];
    let statDataTurnCount = 0;
    let turnIndex = 1;
    const fallbackBaseMs = Date.now();
    let pendingUserParts = [];
    let pendingUserDate;
    let pendingUserName;
    const defaultUserName = userName ?? readUserName(options.fallbackUserName);
    const commitTurn = (userMessage, aiMsg) => {
        const rawNarrative = aiMsg && typeof aiMsg.mes === 'string' ? aiMsg.mes : '';
        const extractedMem = extractMemorySummary(rawNarrative);
        const persistedNarrative = extractedMem.matchedTag === 'memory_summary' ? extractedMem.strippedText : rawNarrative;
        const createdAt = parseIsoTimestamp(aiMsg?.send_date ?? pendingUserDate, fallbackBaseMs + turnIndex);
        const ts = new Date(createdAt).getTime();
        const turn = {
            turnId: `turn-${ts}-${turnIndex}`,
            index: turnIndex,
            ...(userMessage !== undefined ? { userMessage } : {}),
            ...(pendingUserName ? { userName: pendingUserName } : {}),
            ...(aiMsg === null ? { userOnly: true } : {}),
            narrative: persistedNarrative,
            createdAt,
        };
        if (extractedMem.summary) {
            turn.memorySummary = extractedMem.summary;
        }
        if (aiMsg) {
            const thought = extractReasoning(aiMsg);
            if (thought) {
                turn.thought = thought;
            }
            const statData = extractStatData(aiMsg);
            if (statData) {
                turn.statData = statData;
                statDataTurnCount += 1;
            }
        }
        turns.push(turn);
        turnIndex += 1;
    };
    const flushTurn = (aiMsg) => {
        commitTurn(pendingUserParts.length > 0 ? pendingUserParts.join('\n\n') : undefined, aiMsg);
        pendingUserParts = [];
        pendingUserDate = undefined;
        pendingUserName = undefined;
    };
    for (let i = msgStart; i < messages.length; i += 1) {
        const msg = messages[i];
        if (msg.is_user === true) {
            const name = readUserName(msg.name) ?? defaultUserName;
            if (pendingUserParts.length > 0 && pendingUserName !== name)
                flushTurn(null);
            pendingUserName = name;
            pendingUserParts.push(typeof msg.mes === 'string' ? msg.mes : '');
            if (pendingUserDate === undefined) {
                pendingUserDate = msg.send_date;
            }
        }
        else {
            flushTurn(msg);
        }
    }
    if (pendingUserParts.length > 0)
        flushTurn(null);
    return {
        turns,
        greetingIndex,
        skippedSystemCount,
        skippedInvalidLines,
        statDataTurnCount,
        characterName,
        userName,
        ...(chatVariables ? { chatVariables } : {}),
    };
}
//# sourceMappingURL=st-chat-importer.js.map