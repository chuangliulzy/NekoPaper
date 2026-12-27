/** Native MVU consumes InitVar schema declarations before exposing stat_data to scripts. */
export function readableMvuData(data) {
    return readValue(data);
}
// Share unmodified branches. Legacy floor snapshots can be large and must remain intact on read.
function readValue(value) {
    if (!value || typeof value !== 'object')
        return value;
    if (Array.isArray(value)) {
        let clean;
        for (const [index, item] of value.entries()) {
            if (item === '$__META_EXTENSIBLE__$' || (item?.$arrayMeta === true && Object.hasOwn(item, '$meta'))) {
                clean ??= value.slice(0, index);
                continue;
            }
            const child = readValue(item);
            if (child !== item)
                clean ??= value.slice(0, index);
            clean?.push(child);
        }
        return clean ?? value;
    }
    const record = value;
    let clean;
    for (const [key, item] of Object.entries(record)) {
        if (key === '$meta') {
            clean ??= { ...record };
            delete clean.$meta;
        }
        else {
            const child = readValue(item);
            if (child !== item) {
                clean ??= { ...record };
                clean[key] = child;
            }
        }
    }
    return clean ?? value;
}
//# sourceMappingURL=mvu-data.js.map