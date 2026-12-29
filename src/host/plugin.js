import os from 'node:os'
import path from 'node:path'
import { CHANNEL } from '../shared/contract.js'
import { createRpcHandler, TopicGraphService } from './service.js'
import { JsonGraphStore } from './store.js'

// connection.rpc.handle() resolves the carrier from the context that
// registers the channel. Wait for webServer so the channel can mount its route
// instead of activating while the context cannot see the HTTP carrier.
export const inject = ['connection', 'webServer', 'sessionQuery']

/**
 * Resolve the topic-graph index file path.
 *
 * Precedence: DSH_PROFILE_DIR → <profile>/plugin-data, DSH_HOME → <home>,
 * then DSH's default home (~/.dsh). The DSH Desktop Host process may not have
 * DSH env vars in process.env, so fall back to the same default home DSH
 * itself uses instead of failing activation. Blank env values count as unset;
 * explicit values are kept as-is.
 */
export function resolveStorePath(env = process.env, homeDir = os.homedir()) {
  const profileDir = env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.trim() !== '') {
    return path.join(profileDir, 'plugin-data', 'topic-graph', 'index.json')
  }
  const dshHome = env.DSH_HOME
  if (typeof dshHome === 'string' && dshHome.trim() !== '') {
    return path.join(dshHome, 'topic-graph', 'index.json')
  }
  return path.join(homeDir, '.dsh', 'topic-graph', 'index.json')
}

export function apply(ctx, config = {}) {
  config = config ?? {}
  const store = new JsonGraphStore(resolveStorePath(), {
    warn: message => ctx.logger?.warn?.(message),
  })
  const service = new TopicGraphService({
    sessionQuery: ctx.sessionQuery,
    llm: () => ctx.get('llm'),
    getModel: () => {
      if (typeof config.provider === 'string' && config.provider
        && typeof config.model === 'string' && config.model) {
        return { provider: config.provider, model: config.model }
      }
      const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
      return selection ? { provider: selection.provider, model: selection.model } : null
    },
    workspaceRegistry: () => ctx.get('workspaceRegistry'),
    sessionSearch: () => ctx.get('sessionSearch'),
    store,
  })
  ctx.connection.rpc.handle(CHANNEL, createRpcHandler(service))
  ctx.on('workspace/session-deleted', request => {
    void service.handleSessionsDeleted(request.sessionIds)
  })
  ctx.effect(() => () => service.dispose())
}
