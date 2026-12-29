import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { EffortCatalogGroup } from '@/client/effort'
import { HOST_ASSOCIATE_COLON_SINCE } from '@/shared/constants'
import { clientVersionNow, versionSince } from '@/shared/version'

interface CatalogGroupsSnapshot {
    readonly groups: readonly EffortCatalogGroup[]
    readonly failures: readonly { readonly id: string }[]
    readonly status: 'loading' | 'ready' | 'error'
}

export interface CatalogScope {
    getSnapshot(): CatalogGroupsSnapshot
    subscribe(listener: () => void): () => void
    refresh(): void
    dispose(): void
}

interface CatalogResponse {
    readonly ok: boolean
    readonly value?: {
        readonly groups: readonly EffortCatalogGroup[]
        readonly failures?: readonly { readonly id: string }[]
    }
}

interface RemoteFace {
    readonly models?: { catalog(): Promise<CatalogResponse> }
    $on(event: string, listener: () => void): () => void
}

interface CatalogHostView {
    readonly remote?: RemoteFace
    on?(event: string, listener: () => void): () => void
}

const EMPTY_SNAPSHOT: CatalogGroupsSnapshot = { groups: [], failures: [], status: 'loading' }
const ERROR_SNAPSHOT: CatalogGroupsSnapshot = { groups: [], failures: [], status: 'error' }
const EMPTY_SCOPE: CatalogScope = {
    getSnapshot: () => EMPTY_SNAPSHOT,
    subscribe: () => () => {},
    refresh: () => {},
    dispose: () => {},
}

const INVALIDATIONS = [
    'llm/adapters-updated',
    'llm/models-updated',
    'settings/document-updated',
    'credentials/record-updated',
    'credentials/reference-updated',
    'auxiliary-model/changed',
] as const

export function makeCatalogScope(ctx: unknown): CatalogScope {
    const host = ctx as CatalogHostView | undefined
    const remote = host?.remote
    const models = remote?.models
    const listeners = new Set<() => void>()
    let snapshot: CatalogGroupsSnapshot = EMPTY_SNAPSHOT
    let generation = 0
    let disposed = false

    const emit = (next: CatalogGroupsSnapshot): void => {
        if (snapshot.groups === next.groups && snapshot.failures === next.failures && snapshot.status === next.status) return
        snapshot = next
        for (const listener of [...listeners]) listener()
    }
    const load = (): void => {
        if (disposed || models === undefined) return
        const current = ++generation
        if (snapshot.status !== 'ready') emit(EMPTY_SNAPSHOT)
        void models.catalog().then((response) => {
            if (disposed || current !== generation) return
            if (!response.ok || response.value === undefined) {
                if (snapshot.status !== 'ready') emit(ERROR_SNAPSHOT)
                return
            }
            emit({
                groups: Array.isArray(response.value.groups) ? response.value.groups : [],
                failures: Array.isArray(response.value.failures) ? response.value.failures : [],
                status: 'ready',
            })
        }).catch(() => {
            if (disposed || current !== generation) return
            if (snapshot.status !== 'ready') emit(ERROR_SNAPSHOT)
        })
    }

    const offs: (() => void)[] = remote === undefined ? [] : INVALIDATIONS.map((event) => remote.$on(event, load))
    if (host?.on !== undefined) offs.push(host.on('connection/reset', () => { emit(EMPTY_SNAPSHOT); load() }))
    load()
    return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
        },
        refresh: load,
        dispose: () => {
            if (disposed) return
            disposed = true
            generation++
            for (const off of offs) off()
            listeners.clear()
        },
    }
}

export function makeDeferredCatalogScope(ctx: ClientContext): CatalogScope {
    let inner: CatalogScope = EMPTY_SCOPE
    let offInner: () => void = () => {}
    let disposed = false
    const listeners = new Set<() => void>()
    const notify = (): void => {
        for (const listener of [...listeners]) listener()
    }
    const modelsKey = versionSince(clientVersionNow(), HOST_ASSOCIATE_COLON_SINCE)
        ? 'remote:models'
        : 'remote.models'
    ctx.inject(['remote', modelsKey], (sub) => {
        if (disposed) return
        inner = makeCatalogScope(sub)
        offInner = inner.subscribe(notify)
        notify()
        return () => {
            offInner()
            inner.dispose()
            inner = EMPTY_SCOPE
            offInner = () => {}
            notify()
        }
    })
    return {
        getSnapshot: () => inner.getSnapshot(),
        subscribe: (listener) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
        },
        refresh: () => { inner.refresh() },
        dispose: () => {
            if (disposed) return
            disposed = true
            inner.dispose()
            listeners.clear()
        },
    }
}
