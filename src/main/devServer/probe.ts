/**
 * The readiness probe: an HTTP GET to the dev server URL. Any response,
 * whatever its status, means the server accepts connections. https dev
 * servers usually serve a self-signed certificate, so it is not verified:
 * the runner only probes loopback URLs.
 */
import { get as httpGet, type ClientRequest, type IncomingMessage } from 'node:http'
import { get as httpsGet } from 'node:https'

const DEFAULT_PROBE_TIMEOUT_MS = 1000

export function httpProbe(url: string, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      resolve(false)
      return
    }
    const onResponse = (response: IncomingMessage): void => {
      response.resume()
      resolve(true)
    }
    let request: ClientRequest
    try {
      if (parsed.protocol === 'http:') {
        request = httpGet(parsed, { timeout: timeoutMs }, onResponse)
      } else if (parsed.protocol === 'https:') {
        request = httpsGet(parsed, { timeout: timeoutMs, rejectUnauthorized: false }, onResponse)
      } else {
        resolve(false)
        return
      }
    } catch {
      resolve(false)
      return
    }
    request.on('timeout', () => {
      request.destroy()
      resolve(false)
    })
    request.on('error', () => resolve(false))
  })
}
