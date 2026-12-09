import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createKeikiClient } from '../src/keiki.js'
import { createServer } from '../src/tools.js'

const base = 'https://onkeiki.com/api/v1/developer/messaging'
const secret = 'fixture-api-key'
const app = { name: 'starter-tests', version: '0.1.0' }

async function connect(t: TestContext, respond: (request: Request) => Response | Promise<Response>) {
  const keiki = createKeikiClient(secret, async (url, init) => {
    const request = new Request(url, init)
    assert.equal(request.headers.get('Authorization'), `Bearer ${secret}`)
    assert.equal(request.redirect, 'error')
    return respond(request)
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client(app)
  const server = createServer(keiki)
  t.after(async () => {
    await client.close()
    await server.close()
  })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return client
}

test('the stdio entry point starts an MCP server and advertises the four tools', async t => {
  const client = new Client(app)
  t.after(() => client.close())
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', fileURLToPath(new URL('../src/server.ts', import.meta.url))],
    env: { KEIKI_API_KEY: secret },
  }))
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => [tool.name, tool.annotations?.readOnlyHint]), [
    ['list_imessage_lines', true],
    ['list_conversations', true],
    ['read_messages', true],
    ['send_imessage', false],
  ])
})

test('discovers iMessage lines and conversations, then reads inbound history with pagination', async t => {
  const urls: string[] = []
  const line = { id: 'line/1', channel: 'imessage', capabilities: { startConversation: true } }
  const destination = { id: 'dest/1', conversationId: 'dest/1', label: 'Example contact' }
  const message = { id: '42', direction: 'inbound', text: 'I can make it' }
  const client = await connect(t, request => {
    urls.push(request.url)
    assert.equal(request.method, 'GET')
    switch (new URL(request.url).pathname) {
      case '/api/v1/developer/messaging/connections':
        return Response.json({ connections: [line, { id: 'slack_1', channel: 'slack' }], nextCursor: 'slack_1' })
      case '/api/v1/developer/messaging/connections/line%2F1/destinations':
        return Response.json({ destinations: [destination], nextCursor: null })
      case '/api/v1/developer/messaging/conversations/dest%2F1/messages':
        return Response.json({ messages: [message], nextCursor: '42' })
      default:
        return Response.json({ code: 'not_found' }, { status: 404 })
    }
  })
  assert.deepEqual((await client.callTool({
    name: 'list_imessage_lines', arguments: { limit: 2, cursor: 'prev / page' },
  })).structuredContent, { connections: [line], nextCursor: 'slack_1' })
  assert.deepEqual((await client.callTool({
    name: 'list_conversations', arguments: { connectionId: line.id },
  })).structuredContent, { destinations: [destination], nextCursor: null })
  assert.deepEqual((await client.callTool({
    name: 'read_messages', arguments: { conversationId: destination.conversationId, cursor: '43' },
  })).structuredContent, { messages: [message], nextCursor: '42' })
  assert.deepEqual(urls, [
    `${base}/connections?limit=2&cursor=prev+%2F+page`,
    `${base}/connections/line%2F1/destinations`,
    `${base}/conversations/dest%2F1/messages?cursor=43`,
  ])
})

test('sends to a known destination or a phone number and preserves receipts', async t => {
  const writes: unknown[] = []
  const phone = { connectionId: 'line_1', recipient: '+12025550101' }
  const conversation = { connectionId: 'line_1', destinationId: 'dest_1' }
  const client = await connect(t, async request => {
    assert.equal(request.url, `${base}/messages`)
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.get('content-type'), 'application/json')
    writes.push({ key: request.headers.get('Idempotency-Key'), body: await request.json() })
    return writes.length === 1
      ? Response.json({ status: 'accepted', operationId: 'op_1' }, { status: 201 })
      : Response.json({ status: 'delivery_unknown', operationId: 'op_2' }, { status: 202 })
  })
  const send = (target: typeof phone | typeof conversation, idempotencyKey: string) =>
    client.callTool({ name: 'send_imessage', arguments: { target, idempotencyKey, text: 'Test reply' } })
  assert.deepEqual((await send(conversation, 'unique-1')).structuredContent, { status: 'accepted', operationId: 'op_1' })
  assert.deepEqual((await send(phone, 'unique-2')).structuredContent, { status: 'delivery_unknown', operationId: 'op_2' })
  assert.deepEqual((await send(phone, 'unique-2')).structuredContent, { status: 'delivery_unknown', operationId: 'op_2' })
  assert.deepEqual(writes, [
    { key: 'unique-1', body: { target: conversation, text: 'Test reply' } },
    { key: 'unique-2', body: { target: phone, text: 'Test reply' } },
    { key: 'unique-2', body: { target: phone, text: 'Test reply' } },
  ])
})

test('invalid send input never calls Keiki, and API errors omit raw response text', async t => {
  let calls = 0
  const client = await connect(t, () => {
    calls++
    return Response.json({ code: 'operation_in_progress', message: secret }, {
      status: 409, headers: { 'Retry-After': '5' },
    })
  })
  const args = { target: { connectionId: 'line_1', destinationId: 'dest_1' }, text: 'Hi', idempotencyKey: 'unique-1' }
  const send = (overrides = {}) => client.callTool({ name: 'send_imessage', arguments: { ...args, ...overrides } })
  assert.equal((await send({ idempotencyKey: 'not a key' })).isError, true)
  assert.equal((await send({ target: { ...args.target, recipient: '+12025550101' } })).isError, true)
  assert.equal(calls, 0)
  const result = await send()
  assert.equal(result.isError, true)
  assert.deepEqual(result.content, [{
    type: 'text',
    text: 'Keiki HTTP 409: operation_in_progress. Retry-After: 5s. If checking this send again, reuse the same idempotency key and identical input.',
  }])
  assert.equal(calls, 1)
})
