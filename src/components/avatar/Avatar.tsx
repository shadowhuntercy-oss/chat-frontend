import './avatar.css'

interface AvatarProps {
  name: string
  online?: boolean
  size?: number
  slot?: string
}

const GRADIENTS = [
  'linear-gradient(135deg, #6366f1, #a855f7)',
  'linear-gradient(135deg, #0ea5e9, #22d3ee)',
  'linear-gradient(135deg, #f59e0b, #f97316)',
  'linear-gradient(135deg, #10b981, #34d399)',
  'linear-gradient(135deg, #ec4899, #f43f5e)',
  'linear-gradient(135deg, #8b5cf6, #ec4899)',
]

function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

function gradientFor(name: string) {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % GRADIENTS.length
  }
  return GRADIENTS[hash]
}

export function Avatar({ name, online = false, size = 44, slot }: AvatarProps) {
  return (
    <span
      slot={slot}
      className={online ? 'avatar avatar--online' : 'avatar'}
      style={{ width: size, height: size, background: gradientFor(name), fontSize: size * 0.34 }}
      aria-hidden="true"
    >
      {initials(name)}
      {online && <span className="avatar__dot" />}
    </span>
  )
}
