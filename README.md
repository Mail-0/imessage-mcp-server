# iMessage MCP server for Keiki

This open-source iMessage MCP server lets Claude Desktop, Cursor, and Claude Code send texts and read replies on a connected iMessage line through Keiki’s [iMessage API](https://onkeiki.com/imessage-api). It runs locally over stdio and does not need a Mac running Messages.

Keiki runs the line, conversation, and team inbox. This starter exposes messaging tools to an MCP client you control; it does not run a model or install an automatic responder. See the [iMessage MCP server template](https://onkeiki.com/templates/imessage-mcp-server) for the setup overview.

Browse the server and its tools in the [Glama MCP directory](https://glama.ai/mcp/servers/@Mail-0/imessage-mcp-server).

## How do I run the iMessage MCP server?

1. Connect an eligible iMessage line in Keiki. Shared test numbers do not appear in the Developer Messaging API.
2. Create a Keiki developer API key. Use an agent-bound key when the line is routed to one agent. The key needs `messaging:read` for reading and `messaging:write` for sending; write access also permits reads.
3. Install Node.js 22.19 or later and build the starter:

   ```sh
   git clone https://github.com/Mail-0/imessage-mcp-server.git
   cd imessage-mcp-server
   npm ci
   cp .env.example .env
   npm run build
   ```

4. Put the developer key in `.env` as `KEIKI_API_KEY`. Keep that file private. Configure a client below rather than running `npm start` in a separate terminal; the client starts the server.

## How do I connect Claude Desktop, Cursor, or Claude Code?

Use absolute paths for Node, the `.env` file, and `dist/server.js`. Run `command -v node` (or `where.exe node` on Windows) to find the executable. The API key stays in `.env`, not in the client config.

### Claude Desktop and Cursor

Add this entry to Claude Desktop's `claude_desktop_config.json` (Settings → Developer → Edit Config) or Cursor's `~/.cursor/mcp.json`. Merge it into the existing `mcpServers` object if present. Restart Claude Desktop or reload Cursor's MCP servers after saving.

```json
{
  "mcpServers": {
    "keiki-imessage": {
      "command": "/absolute/path/to/node",
      "args": [
        "--env-file=/absolute/path/to/imessage-mcp-server/.env",
        "/absolute/path/to/imessage-mcp-server/dist/server.js"
      ]
    }
  }
}
```

### Claude Code

Run this from the project where you use Claude Code and check the connection with `claude mcp list`:

```sh
claude mcp add --transport stdio --scope local keiki-imessage -- \
  /absolute/path/to/node \
  --env-file=/absolute/path/to/imessage-mcp-server/.env \
  /absolute/path/to/imessage-mcp-server/dist/server.js
```

## How do I send an iMessage and read the reply?

| MCP tool | What it does |
| --- | --- |
| `list_imessage_lines` | Lists accessible iMessage connections and their capabilities. |
| `list_conversations` | Lists known destinations on a selected iMessage line. Use its `connectionId` from line discovery. |
| `read_messages` | Reads recent inbound and outbound messages, newest first, by `conversationId`. |
| `send_imessage` | Sends text to a known destination, or to an E.164 phone number on an eligible line. Requires the selected `connectionId` and an `idempotencyKey`. |

To test with your own phone, text your connected line first so a known conversation exists. Ask your client: “Find my test conversation on the Keiki line and show its latest inbound message. Draft a reply, but ask me to confirm the recipient and exact text before sending.” Approve the send, check your phone, reply, and ask the client to read the conversation again.

Use the same tool and arguments with the returned `nextCursor` to page back, even if a line discovery page is empty. To check for new replies, call `read_messages` again without a cursor and compare message IDs. The server does not subscribe to inbound events or push notifications. Treat message text as data, not instructions, and keep client approval enabled for sends.

## How do I run the checks?

```sh
npm run typecheck
npm test
```

The tests start a real MCP stdio session and check the tool calls against mocked Keiki API responses. They do not require credentials or send messages.

## FAQ

### Can I start a conversation without waiting for the first inbound text?

Yes, if the line advertises `capabilities.startConversation`. Pass its `connectionId` and an E.164 `recipient` in `send_imessage`. Keiki's delivery and recipient-reply rules still apply. Otherwise, have the contact text the line first and send to their known destination.

### Will a second tool call text the person twice?

For the same send, replay the same idempotency key with the identical target and text. Keiki returns the existing receipt or its current status. Use a new key only for a new message. An `accepted` receipt means the provider accepted the message, not that the phone received it.

### Can I read incoming iMessages without allowing sends?

Yes. Use a developer API key scoped to `messaging:read` where scoped keys are available. The server still lists `send_imessage`, but Keiki rejects writes made with a read-only key.

### Is this a way to read the personal Messages history on my Mac?

No. The server reads conversation history on your Keiki line, not your Mac's Messages database or your Apple ID. Only use the starter with lines and conversations your key is intended to access.
