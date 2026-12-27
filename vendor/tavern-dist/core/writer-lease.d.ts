import type { AgentLease, CharacterCard, LeaseRole, Lorebook, Preset, SessionRuntime, StoryTurn, TavernConfig } from './types.js';
/**
 * Lease policy for the reusable subagents.
 *
 * The background analyzer is deliberately NOT leased: it is disposable and killed after every job.
 * The story-writer and the story-plot-planner keep their context across turns and are retired once
 * they have served too many turns or grown past the context budget.
 */
export interface LeasePolicy {
    /** Turns a subagent may serve before it is retired (0 = unlimited). */
    maxTurns: number;
    /** Context size (tokens) a subagent may reach before it is retired (0 = unlimited). */
    maxContextTokens: number;
}
export declare const DEFAULT_LEASE_POLICY: LeasePolicy;
export declare function resolveLeasePolicy(config: TavernConfig, role: LeaseRole): LeasePolicy;
/** Short content digest used to key derived lorebook entries in `seenLorebookKeys`. */
export declare function contentDigest(text: string): string;
/**
 * Seen-key of a constant entry of a dynamic (memory-layer) world book. TableDB row uids are
 * positional, so the token carries a content digest: an updated table re-sends its new text once.
 */
export declare function constantEntryToken(bookId: string, entry: {
    uid: string;
    content: string;
}): string;
/**
 * Seen-key of a chronicle row delivered through the planner's `<recall>`. Keyed on the recalled
 * codes plus the row text (never on the positional uid, which points at another row after inserts).
 */
export declare function recalledEntryToken(codes: ReadonlyArray<string>, content: string): string;
/**
 * Signature of the story context a lease was opened with. Any change to the card, the chat slot,
 * the persona or the preset makes the cached context of the leased subagent stale.
 */
export declare function computeLeaseSignature(params: {
    storyKey: string;
    cardId?: string;
    personaKey?: string;
    presetId?: string;
    contextEpoch?: number;
    /** Role-specific extra key (e.g. the model tier): a change retires the lease and respawns the subagent. */
    extra?: string;
    /** Fingerprint of the story content the subagent was given (card / preset / lorebooks). */
    contentKey?: string;
}): string;
/**
 * Fingerprint of the static story content a lease was opened with: the card's own text and embedded
 * world book, the preset, and the active external lorebooks.
 *
 * The signature alone only sees ids, so editing a card's description, a preset entry or a
 * lorebook would otherwise leave the leased subagent holding the old text. Dynamic memory layers
 * (the analyzer's chat lorebook and the TableDB worldbook) are deliberately excluded: they change
 * every few turns by design and are carried by the turn delta instead.
 */
export declare function computeLeaseContentKey(params: {
    card: CharacterCard;
    preset: Preset | null;
    lorebooks: Lorebook[];
}): string;
/**
 * Digest of the static prompt blocks that ride along with the story content: the Author's Note and
 * the memory-plugin contract. The reused writer keeps them from its first bundle; the turn delta
 * only re-sends them when this digest changes.
 */
export declare function computeStaticPromptDigest(config: TavernConfig): string;
/**
 * Rolling hash over the floors a lease has already served.
 *
 * Only the floors up to `uptoFloor` are covered, so appending a new floor (the normal case: the
 * writer commits it) never invalidates the lease. Editing, deleting or rolling back a floor that
 * the leased writer already saw does change the hash, which retires the lease.
 */
export declare function computeServedFloorsHash(turns: StoryTurn[], uptoFloor: number): string;
/** True when the lease reached either policy threshold and must be retired. */
export declare function leaseExhausted(lease: AgentLease | undefined, policy: LeasePolicy, measuredContextTokens: number): boolean;
export interface LeaseValidity {
    /** The lease may serve another turn. */
    usable: boolean;
    /** Why the lease was retired (empty when usable). */
    reason: string;
}
/**
 * Checks whether `lease` belongs to `windowConversationId`.
 * Subagents can only be messaged or killed by the root conversation window that spawned them;
 * a lease created in another window must be discarded silently without issuing cross-window calls.
 */
export declare function isLeaseOwnedByWindow(lease: AgentLease | undefined, windowConversationId: string | undefined): boolean;
/**
 * Decides whether a lease may serve another turn.
 *
 * A lease is retired when it belongs to a different root window, when the previous reuse wake-up
 * never committed (zombie subagent after host restart or undelivered message), when the story scope
 * changed (card / slot / persona / preset), when the already-served floors were edited or rolled
 * back, or when a policy threshold was reached.
 */
export declare function evaluateLease(params: {
    lease?: AgentLease;
    policy: LeasePolicy;
    storyKey: string;
    contextSignature: string;
    servedFloorsHash: string;
    measuredContextTokens: number;
    /** Root (director window) conversation currently dispatching; cross-window leases are never reused. */
    rootConversationId?: string;
    /** Current committed floor count for the story (used to verify whether a pending writer reuse committed). */
    currentFloorCount?: number;
    /** False when the leased conversation no longer exists on disk (the host closed it). */
    conversationAlive?: boolean;
}): LeaseValidity;
export declare function getLease(session: SessionRuntime, role: LeaseRole): AgentLease | undefined;
export declare function setLease(session: SessionRuntime, role: LeaseRole, lease: AgentLease | undefined): void;
export declare function clearLease(session: SessionRuntime, role: LeaseRole): void;
export declare function clearAllLeases(session: SessionRuntime): void;
/**
 * The message that wakes an idle leased subagent for one more turn.
 *
 * The leased writer must pull the per-turn delta before it commits, so the wake-up message names
 * the tool and the parameter that carries it.
 */
export declare function formatLeaseWakeUp(role: LeaseRole, turnId: string): string;
/**
 * The marker the director uses when it retires a lease and spawns a fresh subagent in its place.
 */
export declare function formatLeaseRetire(role: LeaseRole, conversationId: string): string;
