const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi

/** First absolute http(s) URL in a message, without common trailing punctuation. */
export function extractFirstUrl(text: string): string | undefined {
  URL_PATTERN.lastIndex = 0
  const match = URL_PATTERN.exec(text)
  if (!match) return undefined

  const value = match[0].replace(/[),.;!?]+$/, '')
  try {
    return new URL(value).toString()
  } catch {
    return undefined
  }
}
