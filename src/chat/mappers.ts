import type { ConversationResponse, MessageResponse } from '../api/types'
import { isEncryptedEnvelope } from '../crypto/envelope'
import type { Conversation, Message } from '../store/types'

/** Conversation preview text for content that may be an E2EE envelope. */
export function previewText(content: string): string {
  return isEncryptedEnvelope(content) ? 'Encrypted message' : content
}

export function idFromPk(pk: string, prefix: string): string {
  return pk.startsWith(prefix) ? pk.slice(prefix.length) : pk
}

function otherParticipantIndex(
  conversation: ConversationResponse,
  currentUserId: string,
) {
  const index = conversation.participants.findIndex(
    (participantId) => participantId !== currentUserId,
  )
  return index >= 0 ? index : 0
}

export function mapConversation(
  response: ConversationResponse,
  currentUserId: string,
): Conversation {
  const index = otherParticipantIndex(response, currentUserId)
  const unread = response.unreadMessage?.[currentUserId] ?? 0
  return {
    id: idFromPk(response.PK, 'CONVERSATION#'),
    channelId: response.channelId,
    title: response.participantNames[index] || response.channelId,
    participants: response.participants,
    participantNames: response.participantNames,
    lastMessage: previewText(response.lastMessage || ''),
    lastMessageId: response.lastMessageId,
    unread,
    createdAt: response.createdAt,
    updatedAt: response.updatedAt ?? response.createdAt,
  }
}

export function senderNameFor(
  conversation: Conversation | undefined,
  senderId: string,
): string {
  if (!conversation) return senderId
  const index = conversation.participants.indexOf(senderId)
  return index >= 0 ? conversation.participantNames[index] || senderId : senderId
}

export function mapMessage(
  response: MessageResponse,
  conversation: Conversation | undefined,
): Message {
  const senderId = response.senderId ?? response.sender ?? ''
  return {
    id: idFromPk(response.SK, 'MESSAGE#'),
    conversationId: response.conversationId,
    senderId,
    senderName: senderNameFor(conversation, senderId),
    text: response.content,
    timestamp: response.createdAt,
    ...(response.encrypted ? { encrypted: true } : {}),
    ...(response.attachment ? { attachment: response.attachment } : {}),
    ...(response.linkPreview ? { linkPreview: response.linkPreview } : {}),
  }
}
