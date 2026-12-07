function isSameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function yesterday() {
  const date = new Date()
  date.setDate(date.getDate() - 1)
  return date
}

export function formatClock(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatConversationTime(iso: string) {
  const date = new Date(iso)
  const now = new Date()

  if (isSameDay(date, now)) return formatClock(iso)
  if (isSameDay(date, yesterday())) return 'Yesterday'

  const weekAgo = new Date(now)
  weekAgo.setDate(now.getDate() - 7)
  if (date > weekAgo) {
    return date.toLocaleDateString([], { weekday: 'short' })
  }

  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function formatDayLabel(iso: string) {
  const date = new Date(iso)
  if (isSameDay(date, new Date())) return 'Today'
  if (isSameDay(date, yesterday())) return 'Yesterday'

  return date.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

export function isSameDayAs(iso: string, otherIso: string) {
  return isSameDay(new Date(iso), new Date(otherIso))
}
