export const DEFAULT_TABLE_DATABASE_CONFIG = {
    enabled: false,
    autoUpdateFrequency: 1,
    autoUpdateThreshold: 3,
    updateBatchSize: 3,
    skipUpdateFloors: 0,
    recentChronicleBlueLightCount: 3,
    specialIndexLockEnabled: true,
    externalModelOverride: '',
    worldbookTokenBudget: 16384,
    customTemplateJson: '',
    customTemplateName: '',
};
export const DEFAULT_PLOT_PLANNER_CONFIG = {
    enabled: false,
    contextTurns: 6,
    includeTableDbContext: true,
    enableChronicleRecall: true,
    customPrompt: '',
    subagentModel: 'inherit',
    externalModelOverride: '',
    interval: 20,
    adaptive: false,
    maxInterval: 60,
    retryLimit: 2,
    minSpacing: 0,
    stallFloors: 40,
};
function clampInt(val, fallback, min, max) {
    const n = Number(val);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
}
/** Falls back to `fallback` for anything that is not one of the 4 tiers the host accepts. */
export function resolveSubagentModelTier(raw, fallback) {
    return raw === 'flash' || raw === 'flash_lite' || raw === 'pro' || raw === 'inherit' ? raw : fallback;
}
export function resolveTableDatabaseConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
        enabled: Boolean(r.enabled),
        autoUpdateFrequency: clampInt(r.autoUpdateFrequency, DEFAULT_TABLE_DATABASE_CONFIG.autoUpdateFrequency, 1, 50),
        autoUpdateThreshold: clampInt(r.autoUpdateThreshold, DEFAULT_TABLE_DATABASE_CONFIG.autoUpdateThreshold, 1, 50),
        updateBatchSize: clampInt(r.updateBatchSize, DEFAULT_TABLE_DATABASE_CONFIG.updateBatchSize, 1, 20),
        skipUpdateFloors: clampInt(r.skipUpdateFloors, DEFAULT_TABLE_DATABASE_CONFIG.skipUpdateFloors, 0, 20),
        recentChronicleBlueLightCount: clampInt(r.recentChronicleBlueLightCount, DEFAULT_TABLE_DATABASE_CONFIG.recentChronicleBlueLightCount, 0, 30),
        specialIndexLockEnabled: r.specialIndexLockEnabled !== false,
        externalModelOverride: typeof r.externalModelOverride === 'string' ? r.externalModelOverride.trim() : '',
        worldbookTokenBudget: clampInt(r.worldbookTokenBudget, DEFAULT_TABLE_DATABASE_CONFIG.worldbookTokenBudget, 2048, 65536),
        customTemplateJson: typeof r.customTemplateJson === 'string' ? r.customTemplateJson : '',
        customTemplateName: typeof r.customTemplateName === 'string' ? r.customTemplateName.trim() : '',
    };
}
export function resolvePlotPlannerConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
        enabled: Boolean(r.enabled),
        contextTurns: clampInt(r.contextTurns, DEFAULT_PLOT_PLANNER_CONFIG.contextTurns, 1, 30),
        includeTableDbContext: r.includeTableDbContext !== false,
        enableChronicleRecall: r.enableChronicleRecall !== false,
        customPrompt: typeof r.customPrompt === 'string' ? r.customPrompt : '',
        subagentModel: resolveSubagentModelTier(r.subagentModel, 'inherit'),
        externalModelOverride: typeof r.externalModelOverride === 'string' ? r.externalModelOverride.trim() : '',
        interval: clampInt(r.interval, DEFAULT_PLOT_PLANNER_CONFIG.interval, 1, 200),
        adaptive: r.adaptive === true,
        maxInterval: clampInt(r.maxInterval, DEFAULT_PLOT_PLANNER_CONFIG.maxInterval, 2, 60),
        retryLimit: clampInt(r.retryLimit, DEFAULT_PLOT_PLANNER_CONFIG.retryLimit, 0, 5),
        minSpacing: clampInt(r.minSpacing, DEFAULT_PLOT_PLANNER_CONFIG.minSpacing, 0, 60),
        stallFloors: clampInt(r.stallFloors, DEFAULT_PLOT_PLANNER_CONFIG.stallFloors, 0, 200),
    };
}
//# sourceMappingURL=table-db-types.js.map