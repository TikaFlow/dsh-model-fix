/** 会话状态注入键按宿主版本分版：0.4.0-alpha.1 起用 ':'，否则 '.'；未知按 '.'。 */

import { HOST_ASSOCIATE_COLON_SINCE } from '@/shared/constants'
import { clientVersionNow, versionSince } from '@/shared/version'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 宿主会话状态服务的最小面（只列本仓读取的字段）。 */
export interface SessionStatusEntry {
    readonly running?: boolean
    readonly completionUnread?: boolean
    readonly pendingInteraction?: { readonly kind?: string }
}

export interface SessionStatusSource {
    getSnapshot(): ReadonlyMap<SessionId, SessionStatusEntry>
    subscribe(listener: () => void): () => void
}

export function sessionStatusServiceKey(hostVersion?: string): string {
    return versionSince(hostVersion ?? clientVersionNow(), HOST_ASSOCIATE_COLON_SINCE)
        ? 'uiSession:sessionStatus'
        : 'uiSession.sessionStatus'
}

/** 读取会话状态的 inject 列表。 */
export function sessionStatusInject(base: readonly string[], hostVersion?: string): string[] {
    return [...base, sessionStatusServiceKey(hostVersion)]
}
