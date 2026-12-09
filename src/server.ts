import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createKeikiClient } from './keiki.js'
import { createServer } from './tools.js'

const apiKey = process.env.KEIKI_API_KEY?.trim()
if (!apiKey) {
  console.error('Set KEIKI_API_KEY to a Keiki developer API key before starting.')
  process.exitCode = 1
} else {
  const server = createServer(createKeikiClient(apiKey))
  await server.connect(new StdioServerTransport())
}
