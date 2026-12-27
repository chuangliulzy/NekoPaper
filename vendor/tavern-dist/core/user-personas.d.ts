import type { SessionRuntime, TavernConfig, UserPersonaLibrary, UserPersonaChange } from './types.js';
export declare function readUserPersonas(config: TavernConfig): UserPersonaLibrary;
export declare function personaRevision(value: UserPersonaLibrary): string;
export declare function activePersonaSignature(config: TavernConfig): string | undefined;
export declare function changeUserPersona(config: TavernConfig, change: UserPersonaChange, revision?: string): {
    userPersonas: {
        activeId: string;
        profiles: import("./types.js").UserPersona[];
    };
    userName: string;
    userPersona: string;
    legacyUserName: string;
};
export declare function captureTurnPersona(config: TavernConfig, storyKey: string): NonNullable<SessionRuntime['lastTurnPersona']>;
export declare function readTurnPersona(session: SessionRuntime, storyKey: string): {
    storyKey: string;
    userName: string;
    userPersona: string;
    startedAt: number;
} | undefined;
