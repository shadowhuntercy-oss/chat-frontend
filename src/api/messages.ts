import { listMessagesPage } from './endpoints'
import type { MessageResponse } from './types'

/**
 * Walk the server's message pages until the cursor is exhausted.
 *
 * Pages are newest-first, so the first yield contains the latest messages. The
 * generator exists so callers can persist each page before requesting the next
 * one instead of buffering a conversation's entire history in memory.
 */
export async function* iterateMessagePages(
  conversationId: string,
  token: string,
  pageSize = 100,
): AsyncGenerator<MessageResponse[], void, void> {
  let cursor: string | null = null

  do {
    const page = await listMessagesPage(
      conversationId,
      { limit: pageSize, cursor },
      token,
    )
    yield page.messages
    cursor = page.nextCursor
  } while (cursor)
}
