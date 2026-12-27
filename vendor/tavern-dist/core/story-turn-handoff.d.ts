import type { SessionRuntime, TavernConfig, WriterCommitMode } from './types.js';
export declare function beginTurnHandoff(session: SessionRuntime, config: TavernConfig, storyKey: string, input: string): string;
export declare function formatTurnHandoff(turnId: string): string;
/** Retire planning work for the old turn without interrupting TableDB or archive jobs. */
export declare function clearPlotHandoff(session: SessionRuntime): void;
export declare function clearTurnHandoff(session: SessionRuntime): void;
export declare function formatWriterDispatch(turnId: string, mode?: WriterCommitMode): string;
