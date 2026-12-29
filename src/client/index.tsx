/** 浏览器半入口（dsh.client 声明的 web 侧 cordis 插件）。宿主 settings 面为 ctx.configForms，经 makeScope 包装后供卡片与记忆监听消费。
 * 五处席位一律经 `ctx.slots.inject` 注册的原因见 docs/decisions-ui.md「卡片与编排」。
 * 其中两席（插件详情页 / 组件实例页）在此直接注册；另两个 slot 承载的三个部件受本机设置支配，由 visibility.tsx 编排；末席 `settings.launcher` 由 classic-setting.tsx 遮蔽宿主账号入口。 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// ctx.slots 服务面（SlotRegistry）
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// ctx.locale 服务面
import type {} from '@deepseek-ai/dsh-client-locale/client'
// ctx.configForms 服务面 + ConfigForm 类型
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// Connection RPC 调用面（宿主真类型，type-only）
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
// SlotMap 的 'settings.models.footer' 键声明合并
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
// SlotMap 的 'plugins.bundle.config' / 'plugins.row.config' 键声明合并（宿主 ui-plugin-manager 类型面）
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
// SlotMap 的 'conversation.input.left' 键声明合并（输入框工具行 list 席位，无 owner props）
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Card } from '@/client/card'
import { en } from '@/client/locale-en'
import { CARD_NS } from '@/client/locale-keys'
import { zh } from '@/client/locale-zh'
import { makeRpcCarrier } from '@/client/rpc-carrier'
import { applyEffortMemoryListener } from '@/client/memory-listener'
import { applyLocalePatch } from '@/client/locale-patch'
import { applyLocaleReporter } from '@/client/effort-name'
import { API_NS as PI_AI_NS, PLUGIN_NAME, PLUGIN_NS as MODEL_FIX_NS } from '@/shared/constants'
import { decodeSection } from '@/client/model'
import type { Flags } from '@/client/model'
import { createLocalSettings, seedLocalSettings } from '@/client/local-settings'
import { makeScope, type DecodedScope } from '@/client/scope'
import { makeDeferredCatalogScope } from '@/client/catalog-scope'
import { applySlotVisibility } from '@/client/visibility'
import { applyFloatingButtons } from '@/client/floating-buttons'
import { applyBackToChat } from '@/client/back-to-chat'
import { applyFloatCard } from '@/client/float-card'
import { applyClassicSetting } from '@/client/classic-setting'
import { applyTitleIndicator } from '@/client/title-indicator'
import { decodeHostModelSelection, type HostModelSelectionView } from '@/client/composer'
import { HOST_MODEL_SELECTION_NS } from '@/shared/constants'

/** 提供方 scope 的解码占位值：本卡只消费 snapshot.user（原始用户层），value 无用途；decode 必须永不返回 undefined */
const PROVIDERS_VIEW: readonly unknown[] = []

export const name = PLUGIN_NAME
export const inject = ['slots', 'locale', 'connection']

export function apply(ctx: ClientContext): void {
    // 宿主 get 只收一个 entryId 参数（无 decode spec），段值解码由 makeScope 的 decode 完成
    ctx.inject(['configForms', 'connection'], (child) => {
        const configForms = child.get('configForms') as { get: (ns: string) => ConfigForm<unknown> }
        // connection 已在父级 inject 中声明（必然存在）；rpc 与整套编排同取 child，落在同一 fiber
        const rpc = (child.get('connection') as unknown as { rpc: ClientConnectionRpc }).rpc
        boot(child,
            makeScope(configForms.get(MODEL_FIX_NS), decodeSection),
            makeScope(configForms.get(PI_AI_NS), () => PROVIDERS_VIEW),
            makeScope(configForms.get(HOST_MODEL_SELECTION_NS), decodeHostModelSelection),
            makeDeferredCatalogScope(child),
            rpc,
        )
    })
}

/** 编排体：词典注册、调用面接线、席位注册、记忆监听子 fiber。`ctx` 是子 fiber 的 ctx：注册一律挂它，子 fiber 卸载即级联撤销（理由见 docs/decisions-ui.md「卡片与编排」）。 */
function boot(
    ctx: ClientContext,
    scope: DecodedScope<Flags>,
    providersScope: DecodedScope<readonly unknown[]>,
    hostModelScope: DecodedScope<HostModelSelectionView>,
    catalogScope: ReturnType<typeof makeDeferredCatalogScope>,
    rpc: ClientConnectionRpc,
): void {
    // 词典注册返回 disposer；经 effect 挂载，卸载/HMR 时自动撤销
    ctx.effect(() => ctx.locale.register(CARD_NS, { zh, en }), `${name}: 卡片词典`)
    // scope 的 form 订阅释放挂入本 fiber
    ctx.effect(() => () => { scope.dispose(); providersScope.dispose(); hostModelScope.dispose(); catalogScope.dispose() }, `${name}: 设置作用域 释放`)
    // 必须最先建、最先播种，否则首帧按默认值装卸 UI 再被播种结果抖一下
    const local = createLocalSettings()
    seedLocalSettings(scope, local)
    // 浏览器半调 Node 半的全部出口（写回端点 + 诊断链的读流）见 rpc-carrier.ts
    const { forceUpdate, restoreModels, catalogFreshness, verifyModels, probeEfforts } =
        makeRpcCarrier(rpc)
    // 共用的卡片入参：载体与 scope 逐席相同
    const cardProps = {
        scope,
        local,
        providersScope,
        catalogScope,
        forceUpdate,
        restoreModels,
        catalogFreshness,
        verifyModels,
        probeEfforts,
    }
    // 插件详情页的配置段：keyed 按 entryKey 分发，key 是 npm 包名（不是 patch 条目 id）
    ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: name,
        locale: CARD_NS,
    }, (props) => <Card {...props} defaultOpen {...cardProps} />))
    // patch 声明的组件实例自己的配置页：key = `<npm 包名>#<patch 条目 id>`（宿主 rowConfigKey 拼接）。
    // 注册后「包含的组件」里该实例的 title 变为可点按钮，进入组件详情页；不注册则 title 是纯文本。
    // 与 bundle 席位共用同一张卡（单实例 bundle 两层 UI 同体）
    ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: `${name}#${MODEL_FIX_NS}`,
        locale: CARD_NS,
    }, (props) => <Card {...props} defaultOpen {...cardProps} />))
    applySlotVisibility(ctx, scope, local, cardProps, { scope, hostModelScope, providersScope })

    // 每模型推理级别记忆的运行时监听见 memory-listener.ts
    applyEffortMemoryListener(ctx, scope, local)
    // 界面语言上报：Node 半换名依赖它补齐自动探测的盲区，见 effort-name.ts
    applyLocaleReporter(ctx)
    // 宿主 Default 词条 patch：Scope 订阅挂进本 fiber，随卸载自动恢复原状，见 locale-patch.ts
    applyLocalePatch(ctx, scope)
    // 悬浮按钮组：内容区左侧居中的一组悬浮按钮
    const floatingButtons = applyFloatingButtons(ctx, local)
    floatingButtons.addButton(applyBackToChat(ctx, local))
    floatingButtons.addButton(applyFloatCard(ctx, local, cardProps))
    // 「经典设置」入口：遮蔽宿主账号菜单
    applyClassicSetting(ctx, local)
    applyTitleIndicator(ctx, local)
}
