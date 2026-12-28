export * from './table-db-types.js';
export const DEFAULT_COMPANION_WEB_PORT = 18765;
export function createDefaultCompanionWebConfig() {
    return {
        enabled: false,
        bindMode: 'lan',
        port: DEFAULT_COMPANION_WEB_PORT,
        publicTunnel: false,
    };
}
export function resolveCompanionWebConfig(partial) {
    const def = createDefaultCompanionWebConfig();
    if (!partial)
        return def;
    const rawPort = partial.port;
    const port = typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535
        ? rawPort
        : def.port;
    const bindMode = partial.bindMode === 'loopback' ? 'loopback' : 'lan';
    return {
        enabled: Boolean(partial.enabled),
        bindMode,
        port,
        publicTunnel: Boolean(partial.publicTunnel),
    };
}
export function createDefaultImOutputFormat() {
    return {
        mode: 'clean',
        includeThinking: false,
        includeHeader: true,
        includeStats: false,
        statsDetail: 'mvu',
        includeOptions: true,
        includeSummary: false,
        stripHtmlWidgets: true,
        stripCustomTags: true,
        maxChunkChars: 3800,
    };
}
export function createDefaultImBridgeConfig() {
    return {
        enabled: false,
        provider: 'telegram',
        inboundMode: 'auto',
        inboundEnabled: true,
        outboundEnabled: true,
        onlyReplyToImTurns: false,
        processOutput: true,
        outputFormat: createDefaultImOutputFormat(),
        telegram: {
            apiBaseUrl: 'https://api.telegram.org',
            defaultChatId: '',
            allowedChatIds: [],
            pollTimeoutSec: 25,
        },
        feishu: {
            domain: 'feishu',
            appId: '',
            defaultChatId: '',
            defaultReceiveIdType: 'chat_id',
            allowedChatIds: [],
        },
        discord: {
            apiBaseUrl: 'https://discord.com/api/v10',
            gatewayUrl: '',
            defaultChannelId: '',
            allowedChannelIds: [],
            allowedUserIds: [],
            displayStyle: 'prose',
            useEmbeds: false,
            quoteDialogue: true,
            spoilerThinking: true,
            attachAvatar: true,
            enableButtons: true,
            enableTypingFeedback: true,
            embedColor: 0xc9a26b,
        },
        matrix: {
            homeserverUrl: 'https://matrix.org',
            botUserId: '',
            defaultRoomId: '',
            allowedRoomIds: [],
            allowedSenderIds: [],
            syncTimeoutMs: 25_000,
        },
    };
}
export function resolveImBridgeConfig(partial) {
    const def = createDefaultImBridgeConfig();
    if (!partial)
        return def;
    const rawMaxChunk = partial.outputFormat?.maxChunkChars;
    const maxChunkChars = typeof rawMaxChunk === 'number' && Number.isFinite(rawMaxChunk)
        ? Math.max(500, Math.min(4096, Math.round(rawMaxChunk)))
        : def.outputFormat.maxChunkChars;
    const rawPollTimeout = partial.telegram?.pollTimeoutSec;
    const pollTimeoutSec = typeof rawPollTimeout === 'number' && Number.isFinite(rawPollTimeout)
        ? Math.max(5, Math.min(50, Math.round(rawPollTimeout)))
        : def.telegram.pollTimeoutSec;
    const rawSyncTimeout = partial.matrix?.syncTimeoutMs;
    const syncTimeoutMs = typeof rawSyncTimeout === 'number' && Number.isFinite(rawSyncTimeout)
        ? Math.max(5_000, Math.min(50_000, Math.round(rawSyncTimeout)))
        : def.matrix.syncTimeoutMs;
    const provider = partial.provider === 'feishu' ||
        partial.provider === 'discord' ||
        partial.provider === 'matrix'
        ? partial.provider
        : 'telegram';
    return {
        enabled: Boolean(partial.enabled),
        provider,
        inboundMode: partial.inboundMode === 'sidecar' ||
            partial.inboundMode === 'relay' ||
            partial.inboundMode === 'outbound_only'
            ? partial.inboundMode
            : 'auto',
        inboundEnabled: partial.inboundEnabled ?? def.inboundEnabled,
        outboundEnabled: partial.outboundEnabled ?? def.outboundEnabled,
        onlyReplyToImTurns: Boolean(partial.onlyReplyToImTurns),
        processOutput: partial.processOutput ?? def.processOutput,
        outputFormat: {
            mode: partial.outputFormat?.mode === 'raw' || partial.outputFormat?.mode === 'summary'
                ? partial.outputFormat.mode
                : 'clean',
            includeThinking: Boolean(partial.outputFormat?.includeThinking),
            includeHeader: partial.outputFormat?.includeHeader ?? def.outputFormat.includeHeader,
            includeStats: Boolean(partial.outputFormat?.includeStats),
            statsDetail: partial.outputFormat?.statsDetail === 'basic' ? 'basic' : 'mvu',
            includeOptions: partial.outputFormat?.includeOptions ?? def.outputFormat.includeOptions,
            includeSummary: Boolean(partial.outputFormat?.includeSummary),
            stripHtmlWidgets: partial.outputFormat?.stripHtmlWidgets ?? def.outputFormat.stripHtmlWidgets,
            stripCustomTags: partial.outputFormat?.stripCustomTags ?? def.outputFormat.stripCustomTags,
            maxChunkChars,
        },
        telegram: {
            apiBaseUrl: (partial.telegram?.apiBaseUrl || def.telegram.apiBaseUrl).trim().replace(/\/+$/, ''),
            defaultChatId: (partial.telegram?.defaultChatId ?? '').trim(),
            allowedChatIds: Array.isArray(partial.telegram?.allowedChatIds)
                ? partial.telegram.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)
                : [],
            pollTimeoutSec,
        },
        feishu: {
            domain: partial.feishu?.domain === 'lark' ? 'lark' : 'feishu',
            appId: (partial.feishu?.appId ?? '').trim(),
            defaultChatId: (partial.feishu?.defaultChatId ?? '').trim(),
            defaultReceiveIdType: partial.feishu?.defaultReceiveIdType === 'open_id' ? 'open_id' : 'chat_id',
            allowedChatIds: Array.isArray(partial.feishu?.allowedChatIds)
                ? partial.feishu.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)
                : [],
        },
        discord: (() => {
            const explicitStyle = partial.discord?.displayStyle;
            const displayStyle = explicitStyle === 'prose' || explicitStyle === 'embed' || explicitStyle === 'plain'
                ? explicitStyle
                : partial.discord?.useEmbeds === true
                    ? 'embed'
                    : partial.discord?.useEmbeds === false
                        ? 'plain'
                        : def.discord.displayStyle;
            return {
                apiBaseUrl: (partial.discord?.apiBaseUrl || def.discord.apiBaseUrl).trim().replace(/\/+$/, ''),
                gatewayUrl: (partial.discord?.gatewayUrl ?? '').trim(),
                defaultChannelId: (partial.discord?.defaultChannelId ?? '').trim(),
                allowedChannelIds: Array.isArray(partial.discord?.allowedChannelIds)
                    ? partial.discord.allowedChannelIds.map((id) => String(id).trim()).filter(Boolean)
                    : [],
                allowedUserIds: Array.isArray(partial.discord?.allowedUserIds)
                    ? partial.discord.allowedUserIds.map((id) => String(id).trim()).filter(Boolean)
                    : [],
                displayStyle,
                useEmbeds: displayStyle === 'embed',
                quoteDialogue: partial.discord?.quoteDialogue ?? def.discord.quoteDialogue,
                spoilerThinking: partial.discord?.spoilerThinking ?? def.discord.spoilerThinking,
                attachAvatar: partial.discord?.attachAvatar ?? def.discord.attachAvatar,
                enableButtons: partial.discord?.enableButtons ?? def.discord.enableButtons,
                enableTypingFeedback: partial.discord?.enableTypingFeedback ?? def.discord.enableTypingFeedback,
                embedColor: typeof partial.discord?.embedColor === 'number' && Number.isFinite(partial.discord.embedColor)
                    ? Math.max(0, Math.min(0xffffff, Math.round(partial.discord.embedColor)))
                    : def.discord.embedColor,
            };
        })(),
        matrix: {
            homeserverUrl: (partial.matrix?.homeserverUrl || def.matrix.homeserverUrl).trim().replace(/\/+$/, ''),
            botUserId: (partial.matrix?.botUserId ?? '').trim(),
            defaultRoomId: (partial.matrix?.defaultRoomId ?? '').trim(),
            allowedRoomIds: Array.isArray(partial.matrix?.allowedRoomIds)
                ? partial.matrix.allowedRoomIds.map((id) => String(id).trim()).filter(Boolean)
                : [],
            allowedSenderIds: Array.isArray(partial.matrix?.allowedSenderIds)
                ? partial.matrix.allowedSenderIds.map((id) => String(id).trim()).filter(Boolean)
                : [],
            syncTimeoutMs,
        },
    };
}
export function createDefaultPeriodicAnalyzerConfig() {
    return {
        enabled: false,
        executor: 'subagent',
        subagentModel: 'flash',
        externalApi: {
            url: '',
            model: '',
            thinkingEnabled: false,
            reasoningEffort: '',
        },
        enableSanitizer: true,
        respectCardFraming: true,
        useMemorySummary: false,
        summarySource: 'auto',
        unlimitedInputChars: false,
        activePresetByCard: {},
    };
}
export function resolvePeriodicAnalyzerConfig(partial) {
    const def = createDefaultPeriodicAnalyzerConfig();
    if (!partial)
        return def;
    const executor = partial.executor === 'external_api' ? 'external_api' : 'subagent';
    const subagentModel = partial.subagentModel === 'flash_lite' ||
        partial.subagentModel === 'pro' ||
        partial.subagentModel === 'inherit'
        ? partial.subagentModel
        : 'flash';
    const ext = partial.externalApi;
    const temp = typeof ext?.temperature === 'number' && Number.isFinite(ext.temperature)
        ? Math.max(0, Math.min(2, ext.temperature))
        : undefined;
    const topP = typeof ext?.topP === 'number' && Number.isFinite(ext.topP) && ext.topP > 0 && ext.topP <= 1
        ? ext.topP
        : undefined;
    const maxTokens = typeof ext?.maxTokens === 'number' && Number.isFinite(ext.maxTokens) && ext.maxTokens >= 1
        ? Math.round(ext.maxTokens)
        : undefined;
    const reasoningEffort = ext?.reasoningEffort === 'low' || ext?.reasoningEffort === 'medium' || ext?.reasoningEffort === 'high'
        ? ext.reasoningEffort
        : '';
    return {
        enabled: partial.enabled ?? def.enabled,
        executor,
        subagentModel,
        externalApi: {
            url: String(ext?.url ?? '').trim().replace(/\/+$/, ''),
            model: String(ext?.model ?? '').trim(),
            thinkingEnabled: ext?.thinkingEnabled === true,
            ...(temp !== undefined ? { temperature: temp } : {}),
            ...(topP !== undefined ? { topP } : {}),
            ...(maxTokens !== undefined ? { maxTokens } : {}),
            reasoningEffort,
        },
        enableSanitizer: partial.enableSanitizer ?? def.enableSanitizer,
        respectCardFraming: partial.respectCardFraming ?? def.respectCardFraming,
        useMemorySummary: Boolean(partial.useMemorySummary),
        summarySource: partial.summarySource === 'off' ||
            partial.summarySource === 'memory_summary' ||
            partial.summarySource === 'table_db' ||
            partial.summarySource === 'auto'
            ? partial.summarySource
            : partial.useMemorySummary
                ? 'memory_summary'
                : 'auto',
        unlimitedInputChars: Boolean(partial.unlimitedInputChars),
        activePresetByCard: partial.activePresetByCard && typeof partial.activePresetByCard === 'object'
            ? { ...partial.activePresetByCard }
            : {},
    };
}
export function createDefaultState() {
    return {
        location: '',
        timeOfDay: '',
        mood: '',
        outfit: '',
        affection: 0,
        inventory: [],
        activeGoals: [],
        customFields: {},
        summary: '',
        updatedAt: new Date().toISOString(),
    };
}
export function resolveDirectorSubagentTypes(type) {
    // The enhanced suite is all-or-nothing: picking the enhanced writer switches the background
    // analyzer and the pre-generation plot planner to their enhanced definitions as well.
    if (type === 'story-writer-enhanced') {
        return {
            writerType: 'story-writer-enhanced',
            analyzerType: 'story-analyzer-enhanced',
            plannerType: 'story-plot-planner-enhanced',
        };
    }
    if (type === 'self') {
        return { writerType: 'self', analyzerType: 'story-analyzer', plannerType: 'story-plot-planner' };
    }
    return { writerType: 'story-writer', analyzerType: 'story-analyzer', plannerType: 'story-plot-planner' };
}
export function resolveDirectorWriterModel(raw) {
    return raw === 'flash' || raw === 'flash_lite' || raw === 'pro' ? raw : 'inherit';
}
export function createDefaultConfig() {
    return {
        enabled: true,
        allowExternalApiProxy: false,
        allowHostDomHelperMount: true,
        userName: 'User',
        userPersona: '',
        activeCardId: null,
        activePresetId: null,
        activeLorebookIds: [],
        cooldownTurns: 3,
        stateRefreshInterval: 3,
        postHistoryRefreshInterval: 0,
        enablePostHistoryInjection: true,
        statelessPerTurn: false,
        directorMode: true,
        directorSubagentType: 'story-writer',
        writerCommitMode: 'plain_text_stop_hook',
        writerModel: 'inherit',
        writerLeaseMaxTurns: 8,
        writerLeaseMaxContextTokens: 100000,
        plannerLeaseMaxTurns: 8,
        plannerLeaseMaxContextTokens: 100000,
        enhancedSubagentAcknowledged: false,
        uiTheme: 'muji-white',
        uiScale: 100,
        proseFontSize: 14,
        proseLineHeight: 1.7,
        maxReadingWidth: 0,
        enableRegexBeautify: true,
        unknownTagMode: 'fold',
        authorsNote: '',
        authorsNoteEnabled: false,
        activeChatSlots: {},
    };
}
//# sourceMappingURL=types.js.map