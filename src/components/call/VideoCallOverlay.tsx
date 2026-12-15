import { useEffect, useRef } from 'react'
import { IonButton, IonIcon } from '@ionic/react'
import {
  browsersOutline,
  callOutline,
  closeOutline,
  desktopOutline,
  micOffOutline,
  micOutline,
  videocamOffOutline,
  videocamOutline,
} from 'ionicons/icons'
import type { VideoCallControls } from '../../call/useVideoCall'
import './video-call.css'

function MediaVideo({
  stream,
  muted,
  className,
  label,
}: {
  stream: MediaStream | null
  muted?: boolean
  className?: string
  label: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream
  }, [stream])
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />
}

export function VideoCallOverlay({
  call,
  title,
}: {
  call: VideoCallControls
  title: string
}) {
  const { callState, localStream, remoteStream } = call
  if (callState.status === 'idle' && !callState.error) return null

  const inCall = callState.status === 'in-call' || callState.status === 'connecting' || callState.status === 'outgoing'
  const incoming = callState.status === 'incoming'

  const pip = async () => {
    const video = document.querySelector<HTMLVideoElement>('.video-call__remote')
    if (!video) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await video.requestPictureInPicture()
    } catch (e) {
      console.warn('[call] PiP failed', e)
    }
  }

  return (
    <div className="video-call" role="dialog" aria-label="Video call">
      <div className="video-call__card">
        <div className="video-call__header">
          <div>
            <div className="video-call__title">{callState.incomingFromName || title}</div>
            <div className="video-call__status">
              {callState.status === 'incoming' && 'Incoming call'}
              {callState.status === 'outgoing' && 'Calling…'}
              {callState.status === 'connecting' && 'Connecting…'}
              {callState.status === 'in-call' && 'In call'}
              {callState.status === 'idle' && callState.error}
            </div>
          </div>
          {inCall && (
            <IonButton fill="clear" onClick={() => void pip()} aria-label="Picture in picture">
              <IonIcon slot="icon-only" icon={browsersOutline} />
            </IonButton>
          )}
        </div>

        {incoming ? (
          <div className="video-call__incoming">
            <p>Choose how to join:</p>
            <div className="video-call__toggles">
              <label><input type="checkbox" checked={callState.audioEnabled} onChange={(e) => call.setPreCallOptions({ audioEnabled: e.target.checked })} /> Mic on</label>
              <label><input type="checkbox" checked={callState.videoEnabled} onChange={(e) => call.setPreCallOptions({ videoEnabled: e.target.checked })} /> Camera on</label>
            </div>
            <div className="video-call__actions">
              <IonButton color="success" onClick={() => void call.acceptCall({ audioEnabled: callState.audioEnabled, videoEnabled: callState.videoEnabled })}>
                <IonIcon slot="start" icon={callOutline} /> Accept
              </IonButton>
              <IonButton color="danger" onClick={() => void call.rejectCall()}>
                <IonIcon slot="start" icon={closeOutline} /> Decline
              </IonButton>
            </div>
          </div>
        ) : (
          <>
            {inCall && (
              <div className="video-call__media">
                <MediaVideo stream={remoteStream} className="video-call__remote" label="Remote video" />
                <MediaVideo stream={localStream} muted className="video-call__local" label="Your video" />
              </div>
            )}

            {callState.error && <div className="video-call__error">{callState.error}</div>}

            <div className="video-call__actions">
              {callState.status === 'idle' ? (
                <IonButton onClick={call.dismissError}>Close</IonButton>
              ) : (
                <>
                  <IonButton fill="outline" onClick={() => void call.toggleAudio()} aria-label="Toggle microphone">
                    <IonIcon slot="icon-only" icon={callState.audioEnabled ? micOutline : micOffOutline} />
                  </IonButton>
                  <IonButton fill="outline" onClick={() => void call.toggleVideo()} aria-label="Toggle camera">
                    <IonIcon slot="icon-only" icon={callState.videoEnabled ? videocamOutline : videocamOffOutline} />
                  </IonButton>
                  <IonButton fill="outline" onClick={() => void call.toggleScreenShare()} aria-label="Share screen">
                    <IonIcon slot="icon-only" icon={desktopOutline} />
                  </IonButton>
                  <IonButton color="danger" onClick={() => void call.endCall()}>
                    <IonIcon slot="start" icon={callOutline} /> End
                  </IonButton>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
