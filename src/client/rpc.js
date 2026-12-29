import { CHANNEL } from '../shared/contract.js'

const FALLBACK_ERROR_MESSAGE = '话题图谱请求失败'

/**
 * Build the client-side RPC facade for the topic graph Connection channel.
 *
 * Connection/transport failures propagate unchanged. A `{ ok: false, error }`
 * result becomes an Error carrying the Host error code (and details, when
 * present) so callers can branch on `error.code`.
 */
export function createTransport(connection) {
  async function call(endpoint, payload = {}, signal) {
    const result = await connection.rpc.call(CHANNEL, endpoint, payload, signal)
    if (!result || !result.ok) {
      const info =
        result && typeof result.error === 'object' && result.error !== null ? result.error : {}
      const error = new Error(info.message || FALLBACK_ERROR_MESSAGE)
      error.code = info.code
      if (info.details !== undefined) error.details = info.details
      throw error
    }
    return result.value
  }

  return {
    snapshot: signal => call('snapshot', {}, signal),
    jobStatus: signal => call('jobStatus', {}, signal),
    updateSessions: (payload, signal) => call('updateSessions', payload, signal),
    pauseJob: jobId => call('pauseJob', { jobId }),
    resumeJob: jobId => call('resumeJob', { jobId }),
    cancelJob: jobId => call('cancelJob', { jobId }),
    readQaOriginal: (payload, signal) => call('readQaOriginal', payload, signal),
    searchOriginals: (payload, signal) => call('searchOriginals', payload, signal),
    addManualEdge: payload => call('addManualEdge', payload),
    removeManualEdge: id => call('removeManualEdge', { id }),
    ignoreSharedPair: payload => call('ignoreSharedPair', payload),
    restoreSharedPair: payload => call('restoreSharedPair', payload),
    renameTopic: payload => call('renameTopic', payload),
    mergeTopics: payload => call('mergeTopics', payload),
    removeSessionData: sessionId => call('removeSessionData', { sessionId }),
    setSessionExcluded: payload => call('setSessionExcluded', payload),
    clearAll: () => call('clearAll', {}),
  }
}
