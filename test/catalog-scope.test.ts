/** src/client/catalog-scope.ts 用例：直连 remote.models.catalog、失效刷新、失败保旧值与 error 态、乱序/版本分版 */

import { check, stable } from '@test/helper'
import { makeCatalogScope, makeDeferredCatalogScope } from '@/client/catalog-scope'
import type { CatalogScope } from '@/client/catalog-scope'
import type { Context as ClientContext } from '@deepseek-ai/cordis'

const GROUPS_A = [{ id: 'deepseek-account', name: 'DSH', models: [{ id: 'm1', name: 'M1' }] }]
const GROUPS_B = [{ id: 'acme', name: 'Acme', models: [{ id: 'm2', name: 'M2' }] }]
const FAILURES = [{ id: 'broken' }]
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

function withHostVersion(version: string | undefined, fn: () => void): void {
    const global = globalThis as { window?: unknown }
    const previous = global.window
    global.window = version === undefined ? undefined : { __DSH_BOOT__: { release: { version } } }
    try { fn() } finally {
        if (previous === undefined) delete global.window
        else global.window = previous
    }
}

function harness() {
    const listeners = new Map<string, Set<() => void>>()
    type Answer = { ok: boolean; value?: { groups: unknown; failures?: unknown } }
    let answer: () => Promise<Answer> = () => Promise.resolve({ ok: true, value: { groups: GROUPS_A } })
    const remote = {
        models: { catalog: () => answer() },
        $on: (event: string, listener: () => void) => {
            const set = listeners.get(event) ?? new Set()
            set.add(listener)
            listeners.set(event, set)
            return () => { set.delete(listener) }
        },
    }
    const ctx = {
        remote,
        on: (event: string, listener: () => void) => remote.$on(event, listener),
    }
    const emit = (event: string): void => {
        for (const listener of [...(listeners.get(event) ?? [])]) listener()
    }
    const setAnswer = (next: typeof answer): void => { answer = next }
    const listenerCount = (): number => [...listeners.values()].reduce((n, set) => n + set.size, 0)
    return { ctx, remote, emit, setAnswer, listenerCount }
}

export async function run(): Promise<void> {
    // ---------- 初始读取 + 失效刷新 + 失败保旧值 ----------
    const h = harness()
    const scope = makeCatalogScope(h.ctx)
    await flush()
    check('初始目录读取', stable(scope.getSnapshot().groups) === stable(GROUPS_A))
    let notified = 0
    const off = scope.subscribe(() => { notified++ })
    h.setAnswer(() => Promise.resolve({ ok: true, value: { groups: GROUPS_B, failures: FAILURES } }))
    h.emit('llm/adapters-updated')
    await flush()
    check('失效事件刷新目录并透出 failures',
        notified === 1 && stable(scope.getSnapshot().groups) === stable(GROUPS_B)
        && stable(scope.getSnapshot().failures) === stable(FAILURES))
    h.setAnswer(() => Promise.resolve({ ok: true, value: { groups: GROUPS_B, failures: [] } }))
    scope.refresh()
    await flush()
    check('仅 failures 变化也通知', notified === 2 && stable(scope.getSnapshot().failures) === stable([]))
    h.setAnswer(() => Promise.resolve({ ok: false }))
    scope.refresh()
    await flush()
    check('ok:false 保留旧目录', notified === 2 && stable(scope.getSnapshot().groups) === stable(GROUPS_B))
    h.setAnswer(() => Promise.reject(new Error('down')))
    scope.refresh()
    await flush()
    check('请求异常保留旧目录', notified === 2 && stable(scope.getSnapshot().groups) === stable(GROUPS_B))
    h.setAnswer(() => Promise.resolve({ ok: true, value: { groups: GROUPS_A } }))
    scope.refresh()
    await flush()
    check('再次 refresh 恢复目录', notified === 3 && stable(scope.getSnapshot().groups) === stable(GROUPS_A))
    off()
    scope.dispose()
    check('dispose 退订全部宿主事件', h.listenerCount() === 0)

    // ---------- 首次加载失败标记 error，非数组字段收敛为空 ----------
    const failed = harness()
    failed.setAnswer(() => Promise.resolve({ ok: false }))
    const failedScope = makeCatalogScope(failed.ctx)
    await flush()
    check('首次加载失败标记 error', failedScope.getSnapshot().status === 'error')
    failed.setAnswer(() => Promise.reject(new Error('down')))
    failedScope.refresh()
    await flush()
    check('异常刷新维持 error', failedScope.getSnapshot().status === 'error')
    failed.setAnswer(() => Promise.resolve({ ok: true, value: { groups: 'bad', failures: 'bad' } }))
    failedScope.refresh()
    await flush()
    check('非数组字段收敛为空且转 ready',
        failedScope.getSnapshot().status === 'ready'
        && stable(failedScope.getSnapshot().groups) === stable([])
        && stable(failedScope.getSnapshot().failures) === stable([]))
    failedScope.dispose()

    // ---------- 连接重置：清目录并重载 ----------
    const reset = harness()
    const resetScope = makeCatalogScope(reset.ctx)
    await flush()
    reset.emit('connection/reset')
    check('connection/reset 立即清空目录', stable(resetScope.getSnapshot().groups) === stable([]))
    await flush()
    check('connection/reset 后重新读取', stable(resetScope.getSnapshot().groups) === stable(GROUPS_A))
    resetScope.dispose()

    // ---------- 乱序响应：旧请求晚到不覆盖新结果 ----------
    const stale = harness()
    let resolveFirst!: (value: { ok: boolean; value: { groups: typeof GROUPS_A } }) => void
    let first = true
    stale.setAnswer(() => first
        ? new Promise((resolve) => { first = false; resolveFirst = resolve })
        : Promise.resolve({ ok: true, value: { groups: GROUPS_B } }))
    const staleScope = makeCatalogScope(stale.ctx)
    stale.emit('settings/document-updated')
    await flush()
    check('并发重拉已采纳新结果', stable(staleScope.getSnapshot().groups) === stable(GROUPS_B))
    resolveFirst({ ok: true, value: { groups: GROUPS_A } })
    await flush()
    check('旧请求晚到被代数闸门丢弃', stable(staleScope.getSnapshot().groups) === stable(GROUPS_B))
    staleScope.dispose()

    // ---------- 宿主服务缺席 ----------
    const empty = makeCatalogScope(undefined)
    check('宿主缺席得空目录', stable(empty.getSnapshot().groups) === stable([]))
    empty.refresh()
    empty.dispose()

    // ---------- 延迟绑定：关联服务键按宿主版本分版 ----------
    const runDeferred = async (version: string | undefined, expectedKey: string): Promise<void> => {
        const h = harness()
        const state: { callback?: (sub: { remote: unknown }) => (() => void) | void; deps?: readonly string[] } = {}
        const fakeCtx = {
            inject: (deps: readonly string[], callback: (sub: { remote: unknown }) => (() => void) | void) => {
                state.deps = deps
                state.callback = callback
                return callback({ remote: h.remote })
            },
        } as unknown as ClientContext
        let deferred!: CatalogScope
        withHostVersion(version, () => { deferred = makeDeferredCatalogScope(fakeCtx) })
        check(`deferred inject 等待 remote 与 ${expectedKey}`, stable(state.deps) === stable(['remote', expectedKey]))
        await flush()
        check(`deferred 读到宿主目录（${expectedKey}）`, stable(deferred.getSnapshot().groups) === stable(GROUPS_A))
        let notified = 0
        deferred.subscribe(() => { notified++ })
        h.setAnswer(() => Promise.resolve({ ok: true, value: { groups: GROUPS_B } }))
        h.emit('llm/adapters-updated')
        await flush()
        check(`deferred 跟随刷新（${expectedKey}）`, notified === 1 && stable(deferred.getSnapshot().groups) === stable(GROUPS_B))
        deferred.dispose()
        check(`deferred.dispose 释放 inner（${expectedKey}）`, h.listenerCount() === 0)
        state.callback?.({ remote: h.remote })
        await flush()
        check(`deferred.dispose 后忽略晚到 inject（${expectedKey}）`, h.listenerCount() === 0)
    }
    await runDeferred('0.3.0-rc.1', 'remote.models')
    await runDeferred('0.4.0-rc.2', 'remote:models')
    await runDeferred(undefined, 'remote.models')
}
