/**
 * Zero-dependency ISO/IEC 18004 QR Code SVG encoder (Byte mode, ECC Level L, Versions 1–10).
 * Used locally for LAN Companion PWA pairing without contacting any external image service.
 */
export interface QrMatrix {
    version: number;
    size: number;
    modules: Uint8Array;
}
export declare function encodeQrMatrix(text: string): QrMatrix;
export declare function renderQrSvg(text: string, options?: {
    quietZone?: number;
    darkColor?: string;
    lightColor?: string;
}): string;
