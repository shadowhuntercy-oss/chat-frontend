import { useCallback, useEffect, useRef, useState } from 'react'
import { sendCallSignal } from '../api/calls'
import type { RealtimeCallPayload } from '../api/types'
import { subscribeToCallSignals } from '../realtime/useRealtimeMessages'

type CallStatus = 'idle' | 'incoming' | 'outgoing' | 'connecting' | 'in-call'

interface CallState {
  status: CallStatus
  conversationId: string | null
  peerUserId: string | null
  incomingFromName?: string
  audioEnabled: boolean
  videoEnabled: boolean
  screenSharing: boolean
  remoteHasVideo: boolean
  error: string | null
}

const INITIAL: CallState = {
  status: 'idle',
  conversationId: null,
  peerUserId: null,
  audioEnabled: true,
  videoEnabled: true,
  screenSharing: false,
  remoteHasVideo: false,
  error: null,
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
}

function getPeerId(participants: string[], currentUserId: string): string | null {
  return participants.find((id) => id !== currentUserId) ?? null
}

export function useVideoCall(options: {
  currentUserId: string
  token: string | null
  activeConversationId: string | null
  activeConversationParticipants: string[]
  activeConversationTitle?: string
}) {
  const { currentUserId, token, activeConversationId, activeConversationParticipants, activeConversationTitle } = options
  const [state, setState] = useState<CallState>(INITIAL)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)

  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const remoteStreamRef = useRef<MediaStream | null>(null)
  const screenTrackRef = useRef<MediaStreamTrack | null>(null)
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null)
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([])
  const stateRef = useRef(state)
  const tokenRef = useRef(token)

  useEffect(() => { stateRef.current = state }, [state])
  useEffect(() => { tokenRef.current = token }, [token])

  const setPartial = (patch: Partial<CallState>) =>
    setState((s) => ({ ...s, ...patch }))

  const cleanup = useCallback(() => {
    const pc = pcRef.current
    if (pc) {
      pc.onicecandidate = null
      pc.ontrack = null
      pc.onconnectionstatechange = null
      pc.close()
    }
    pcRef.current = null

    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    screenTrackRef.current?.stop()
    screenTrackRef.current = null
    cameraTrackRef.current = null

    remoteStreamRef.current?.getTracks().forEach((t) => t.stop())
    remoteStreamRef.current = null
    pendingCandidatesRef.current = []

    setLocalStream(null)
    setRemoteStream(null)
    setState(INITIAL)
  }, [])

  const sendSignal = useCallback(async (toUserId: string, conversationId: string, type: RealtimeCallPayload['type'], payload?: unknown) => {
    const t = tokenRef.current
    if (!t) throw new Error('Not authenticated')
    await sendCallSignal({ conversationId, toUserId, type, payload }, t)
  }, [])

  const ensurePeerConnection = useCallback((peerUserId: string, conversationId: string) => {
    if (pcRef.current) return pcRef.current
    const pc = new RTCPeerConnection(RTC_CONFIG)
    pcRef.current = pc

    const remote = new MediaStream()
    remoteStreamRef.current = remote
    setRemoteStream(remote)

    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        if (!remote.getTracks().find((t) => t.id === track.id)) remote.addTrack(track)
      })
      if (event.track && !remote.getTracks().find((t) => t.id === event.track.id)) {
        remote.addTrack(event.track)
      }
      setRemoteStream(new MediaStream(remote.getTracks()))
      setPartial({ remoteHasVideo: remote.getVideoTracks().some((t) => t.enabled) })
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void sendSignal(peerUserId, conversationId, 'ice-candidate', event.candidate.toJSON()).catch((e) =>
          console.warn('[call] failed to send ICE candidate', e),
        )
      }
    }

    pc.onconnectionstatechange = () => {
      const cs = pc.connectionState
      if (cs === 'connected') setPartial({ status: 'in-call' })
      if (cs === 'failed' || cs === 'closed') {
        setPartial({ error: 'Call connection failed.' })
        cleanup()
      }
    }

    return pc
  }, [cleanup, sendSignal])

  const ensureLocalMedia = useCallback(async (audioEnabled: boolean, videoEnabled: boolean) => {
    if (localStreamRef.current) return localStreamRef.current
    if (!audioEnabled && !videoEnabled) {
      const empty = new MediaStream()
      localStreamRef.current = empty
      setLocalStream(empty)
      return empty
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioEnabled,
      video: videoEnabled ? { facingMode: 'user' } : false,
    })
    localStreamRef.current = stream
    cameraTrackRef.current = stream.getVideoTracks()[0] ?? null
    setLocalStream(stream)
    return stream
  }, [])

  const addTracksToPc = useCallback((pc: RTCPeerConnection, stream: MediaStream) => {
    const existing = new Set(pc.getSenders().map((s) => s.track?.id).filter(Boolean))
    stream.getTracks().forEach((track) => {
      if (!existing.has(track.id)) pc.addTrack(track, stream)
    })
  }, [])

  const startCall = useCallback(async (opts?: { audioEnabled?: boolean; videoEnabled?: boolean }) => {
    const conversationId = activeConversationId
    if (!conversationId || !token) return
    const peerUserId = getPeerId(activeConversationParticipants, currentUserId)
    if (!peerUserId) {
      setPartial({ error: 'No other participant to call.' })
      return
    }

    const audioEnabled = opts?.audioEnabled ?? true
    const videoEnabled = opts?.videoEnabled ?? true
    setState({ ...INITIAL, status: 'outgoing', conversationId, peerUserId, audioEnabled, videoEnabled })

    try {
      const stream = await ensureLocalMedia(audioEnabled, videoEnabled)
      const pc = ensurePeerConnection(peerUserId, conversationId)
      addTracksToPc(pc, stream)

      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await sendSignal(peerUserId, conversationId, 'call-invite', { title: activeConversationTitle ?? 'Call' })
      await sendSignal(peerUserId, conversationId, 'offer', offer)
    } catch (e: any) {
      console.warn('[call] start failed', e)
      setPartial({ error: e?.message || 'Could not start call.', status: 'idle' })
      cleanup()
    }
  }, [activeConversationId, activeConversationParticipants, activeConversationTitle, addTracksToPc, cleanup, currentUserId, ensureLocalMedia, ensurePeerConnection, sendSignal, token])

  const acceptCall = useCallback(async (opts?: { audioEnabled?: boolean; videoEnabled?: boolean }) => {
    const { conversationId, peerUserId } = stateRef.current
    if (!conversationId || !peerUserId || !tokenRef.current) return
    const audioEnabled = opts?.audioEnabled ?? stateRef.current.audioEnabled
    const videoEnabled = opts?.videoEnabled ?? stateRef.current.videoEnabled
    setPartial({ status: 'connecting', audioEnabled, videoEnabled, error: null })

    try {
      const stream = await ensureLocalMedia(audioEnabled, videoEnabled)
      const pc = ensurePeerConnection(peerUserId, conversationId)
      addTracksToPc(pc, stream)

      await sendSignal(peerUserId, conversationId, 'call-accept')
      if (pc.signalingState === 'have-remote-offer') {
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        await sendSignal(peerUserId, conversationId, 'answer', answer)
      }
      for (const c of pendingCandidatesRef.current.splice(0)) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
      }
    } catch (e: any) {
      console.warn('[call] accept failed', e)
      setPartial({ error: e?.message || 'Could not accept call.' })
      cleanup()
    }
  }, [addTracksToPc, cleanup, ensureLocalMedia, ensurePeerConnection, sendSignal])

  const rejectCall = useCallback(async () => {
    const { conversationId, peerUserId } = stateRef.current
    if (conversationId && peerUserId) {
      await sendSignal(peerUserId, conversationId, 'call-reject').catch(() => {})
    }
    cleanup()
  }, [cleanup, sendSignal])

  const endCall = useCallback(async () => {
    const { conversationId, peerUserId } = stateRef.current
    if (conversationId && peerUserId) {
      await sendSignal(peerUserId, conversationId, 'call-end').catch(() => {})
    }
    cleanup()
  }, [cleanup, sendSignal])

  const toggleAudio = useCallback(async () => {
    const stream = localStreamRef.current
    let audioTracks = stream?.getAudioTracks() ?? []
    if (audioTracks.length === 0 && !stateRef.current.audioEnabled) {
      try {
        const extra = await navigator.mediaDevices.getUserMedia({ audio: true })
        const track = extra.getAudioTracks()[0]
        if (track) {
          const s = localStreamRef.current ?? new MediaStream()
          s.addTrack(track)
          localStreamRef.current = s
          setLocalStream(new MediaStream(s.getTracks()))
          const pc = pcRef.current
          if (pc) pc.addTrack(track, s)
          audioTracks = [track]
        }
      } catch (e) {
        console.warn('[call] enable audio failed', e)
        return
      }
    }
    const enabled = !stateRef.current.audioEnabled
    audioTracks.forEach((t) => { t.enabled = enabled })
    setPartial({ audioEnabled: enabled })
  }, [])

  const toggleVideo = useCallback(async () => {
    const stream = localStreamRef.current
    let videoTracks = stream?.getVideoTracks() ?? []
    if (videoTracks.length === 0 && !stateRef.current.videoEnabled) {
      try {
        const extra = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
        const track = extra.getVideoTracks()[0]
        if (track) {
          const s = localStreamRef.current ?? new MediaStream()
          s.addTrack(track)
          localStreamRef.current = s
          cameraTrackRef.current = track
          setLocalStream(new MediaStream(s.getTracks()))
          const pc = pcRef.current
          if (pc) {
            const sender = pc.getSenders().find((sn) => sn.track?.kind === 'video')
            if (sender) await sender.replaceTrack(track)
            else pc.addTrack(track, s)
          }
          setPartial({ videoEnabled: true })
          return
        }
      } catch (e) {
        console.warn('[call] enable video failed', e)
        return
      }
    }
    const enabled = !stateRef.current.videoEnabled
    videoTracks.forEach((t) => { t.enabled = enabled })
    setPartial({ videoEnabled: enabled })
  }, [])

  const toggleScreenShare = useCallback(async () => {
    const pc = pcRef.current
    if (!pc) return
    if (stateRef.current.screenSharing) {
      const screenTrack = screenTrackRef.current
      screenTrack?.stop()
      screenTrackRef.current = null
      const cam = cameraTrackRef.current
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video')
      if (sender) await sender.replaceTrack(cam ?? null)
      const s = localStreamRef.current
      if (s && screenTrack) {
        s.removeTrack(screenTrack)
        if (cam && !s.getVideoTracks().includes(cam)) s.addTrack(cam)
        setLocalStream(new MediaStream(s.getTracks()))
      }
      setPartial({ screenSharing: false, videoEnabled: Boolean(cam && cam.enabled) })
      return
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true })
      const screenTrack = display.getVideoTracks()[0]
      if (!screenTrack) return
      screenTrackRef.current = screenTrack
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video')
      if (sender) await sender.replaceTrack(screenTrack)
      else {
        const s = localStreamRef.current ?? new MediaStream()
        pc.addTrack(screenTrack, s)
      }
      const s = localStreamRef.current ?? new MediaStream()
      const cam = s.getVideoTracks().find((t) => t.id !== screenTrack.id)
      if (cam) { cameraTrackRef.current = cam; s.removeTrack(cam) }
      s.addTrack(screenTrack)
      localStreamRef.current = s
      setLocalStream(new MediaStream(s.getTracks()))
      screenTrack.onended = () => {
        if (stateRef.current.screenSharing) void toggleScreenShare()
      }
      setPartial({ screenSharing: true, videoEnabled: true })
    } catch (e) {
      console.warn('[call] screen share failed', e)
    }
  }, [])

  useEffect(() => {
    return subscribeToCallSignals(async (payload) => {
      if (payload.toUserId !== currentUserId) return
      const s = stateRef.current

      if (payload.type === 'call-invite') {
        if (s.status !== 'idle') {
          await sendSignal(payload.fromUserId, payload.conversationId, 'call-reject', { reason: 'busy' }).catch(() => {})
          return
        }
        setState({
          ...INITIAL,
          status: 'incoming',
          conversationId: payload.conversationId,
          peerUserId: payload.fromUserId,
          incomingFromName: (payload.payload as any)?.title,
        })
        return
      }

      if (s.conversationId && payload.conversationId !== s.conversationId) return
      if (s.peerUserId && payload.fromUserId !== s.peerUserId) return

      if (payload.type === 'call-reject') {
        setPartial({ error: 'Call was declined.' })
        cleanup()
        return
      }
      if (payload.type === 'call-cancel' || payload.type === 'call-end') {
        cleanup()
        return
      }
      if (payload.type === 'call-accept') {
        if (s.status === 'outgoing') setPartial({ status: 'connecting' })
        return
      }
      if (payload.type === 'offer') {
        const peerUserId = payload.fromUserId
        const conversationId = payload.conversationId
        const pc = ensurePeerConnection(peerUserId, conversationId)
        await pc.setRemoteDescription(new RTCSessionDescription(payload.payload as RTCSessionDescriptionInit))
        for (const c of pendingCandidatesRef.current.splice(0)) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
        }
        if (stateRef.current.status === 'connecting' || stateRef.current.status === 'in-call') {
          const stream = localStreamRef.current
          if (stream) addTracksToPc(pc, stream)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          await sendSignal(peerUserId, conversationId, 'answer', answer)
        } else {
          setPartial({ status: 'incoming', conversationId, peerUserId })
        }
        return
      }
      if (payload.type === 'answer') {
        const pc = pcRef.current
        if (!pc) return
        await pc.setRemoteDescription(new RTCSessionDescription(payload.payload as RTCSessionDescriptionInit))
        for (const c of pendingCandidatesRef.current.splice(0)) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
        }
        return
      }
      if (payload.type === 'ice-candidate') {
        const candidate = payload.payload as RTCIceCandidateInit
        const pc = pcRef.current
        if (!pc || !pc.remoteDescription) {
          pendingCandidatesRef.current.push(candidate)
          return
        }
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {})
      }
    })
  }, [addTracksToPc, cleanup, currentUserId, ensurePeerConnection, sendSignal])

  const dismissError = () => setPartial({ error: null })

  return {
    callState: state,
    localStream,
    remoteStream,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleAudio,
    toggleVideo,
    toggleScreenShare,
    dismissError,
    setPreCallOptions: (opts: { audioEnabled?: boolean; videoEnabled?: boolean }) => setPartial(opts),
  }
}

export type VideoCallControls = ReturnType<typeof useVideoCall>
