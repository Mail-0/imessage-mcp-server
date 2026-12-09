import { z } from 'zod'

const endpoint = 'https://onkeiki.com/api/v1/developer/messaging'
const object = z.record(z.string(), z.unknown())
const connectionsPage = z.object({
  connections: z.array(z.looseObject({ channel: z.string() })),
  nextCursor: z.string().nullable(),
})

export type Page = { limit?: number; cursor?: string }
export type Target =
  | { connectionId: string; destinationId: string }
  | { connectionId: string; recipient: string }

export function createKeikiClient(apiKey: string, fetcher = fetch) {
  async function request(path: string, query?: Page, write?: { target: Target; text: string; idempotencyKey: string }) {
    const url = new URL(endpoint + path)
    if (query?.limit !== undefined) url.searchParams.set('limit', String(query.limit))
    if (query?.cursor !== undefined) url.searchParams.set('cursor', query.cursor)
    const headers = new Headers({ Authorization: `Bearer ${apiKey}`, Accept: 'application/json' })
    if (write) {
      headers.set('Content-Type', 'application/json')
      headers.set('Idempotency-Key', write.idempotencyKey)
    }

    const response = await fetcher(url, {
      method: write ? 'POST' : 'GET',
      headers,
      body: write && JSON.stringify({ target: write.target, text: write.text }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new Error(write
        ? 'Keiki could not be reached. Delivery may be unknown; replay with the same idempotency key and identical input.'
        : 'Keiki could not be reached.')
    })
    const parsed = object.safeParse(await response.json().catch(() => null))
    if (!response.ok) {
      const code = parsed.success ? parsed.data.code : undefined
      const retryAfter = response.headers.get('Retry-After')
      const details = typeof code === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(code) ? `: ${code}` : ''
      const retry = retryAfter && /^\d+$/.test(retryAfter) ? ` Retry-After: ${retryAfter}s.` : ''
      const replay = write && (response.status >= 500 || code === 'operation_in_progress')
        ? ' If checking this send again, reuse the same idempotency key and identical input.'
        : ''
      throw new Error(`Keiki HTTP ${response.status}${details}.${retry}${replay}`)
    }
    if (!parsed.success) {
      throw new Error(write
        ? 'Keiki returned an invalid send receipt. Replay with the same idempotency key and identical input.'
        : 'Keiki returned an invalid JSON response.')
    }
    return parsed.data
  }

  return {
    async listLines(page: Page) {
      const parsed = connectionsPage.safeParse(await request('/connections', page))
      if (!parsed.success) throw new Error('Keiki returned an invalid connections page.')
      const { connections, nextCursor } = parsed.data
      return { connections: connections.filter(connection => connection.channel === 'imessage'), nextCursor }
    },
    listConversations(connectionId: string, page: Page) {
      return request(`/connections/${encodeURIComponent(connectionId)}/destinations`, page)
    },
    readMessages(conversationId: string, page: Page) {
      return request(`/conversations/${encodeURIComponent(conversationId)}/messages`, page)
    },
    sendMessage(target: Target, text: string, idempotencyKey: string) {
      return request('/messages', undefined, { target, text, idempotencyKey })
    },
  }
}
