// client/session-status-inject.ts 纯函数测试（显式传版本，不依赖 window）
import { sessionStatusInject, sessionStatusServiceKey } from '@/client/session-status-inject'
import { check } from '@test/helper'

export function run(): void {
    check('0.3.0-rc.1 注入点号键',
        sessionStatusInject(['uiSession', 'sessions'], '0.3.0-rc.1').join(',')
        === 'uiSession,sessions,uiSession.sessionStatus')
    check('0.4.0-alpha.1 起注入冒号键',
        sessionStatusInject(['uiSession', 'sessions'], '0.4.0-alpha.1').join(',')
        === 'uiSession,sessions,uiSession:sessionStatus')
    check('最新版沿用冒号键',
        sessionStatusInject(['uiSession', 'sessions'], '0.4.1-alpha.1').join(',')
        === 'uiSession,sessions,uiSession:sessionStatus')
    check('版本未知按未达处理（点号键）',
        sessionStatusServiceKey(undefined) === 'uiSession.sessionStatus')
    check('不改传入数组',
        (() => {
            const base = ['uiSession', 'sessions']
            sessionStatusInject(base, '0.4.0-alpha.1')
            return base.length === 2
        })())
}
