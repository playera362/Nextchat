import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import type { CallSessionState } from '../types';
import { Avatar } from './Avatar';
import { formatDuration } from '../utils/format';

interface CallOverlayProps {
  call: CallSessionState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  mediaError: string | null;
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
}

export function CallOverlay({
  call,
  localStream,
  remoteStream,
  mediaError,
  onAccept,
  onDecline,
  onEnd,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  useEffect(() => {
    if (call.status !== 'connected' || !call.startedAt) {
      setElapsed(0);
      return;
    }
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - call.startedAt!) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [call.status, call.startedAt]);

  function toggleMic() {
    if (!localStream) return;
    const next = !micMuted;
    localStream.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMicMuted(next);
  }

  function toggleCam() {
    if (!localStream) return;
    const next = !camOff;
    localStream.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setCamOff(next);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#0B141A]/95 backdrop-blur-md flex flex-col items-center justify-between p-6 text-white">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div className="text-center mt-4">
        <p className="text-xs font-mono text-[#00A884] uppercase tracking-wider">
          {call.mode === 'video' ? 'Video Call' : 'Voice Call'}
        </p>
        <h2 className="text-2xl font-bold mt-1">{call.peer.name}</h2>
        <p className="text-sm text-white/70 mt-1 font-mono">
          {call.status === 'connected'
            ? formatDuration(elapsed)
            : call.direction === 'incoming'
              ? 'Incoming call...'
              : call.status === 'connecting'
                ? 'Connecting...'
                : 'Ringing...'}
        </p>
      </div>

      {/* Video Stage or Audio Avatar */}
      <div className="relative w-full max-w-2xl flex-1 my-6 rounded-2xl overflow-hidden bg-[#111B21] border border-white/10 flex items-center justify-center">
        {call.mode === 'video' && remoteStream ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-4 p-8 text-center">
            <Avatar
              name={call.peer.name}
              uid={call.peer.uid}
              avatarUrl={call.peer.avatarUrl}
              size="xl"
            />
            {mediaError && (
              <p className="text-xs text-amber-300 max-w-sm bg-amber-950/50 border border-amber-800/50 rounded-xl px-3 py-2">
                {mediaError}
              </p>
            )}
          </div>
        )}

        {call.mode === 'video' && localStream && (
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className="absolute bottom-4 right-4 w-32 sm:w-44 aspect-video object-cover rounded-xl border border-white/20 shadow-xl bg-black"
          />
        )}
      </div>

      {/* Call Controls */}
      <div className="flex items-center gap-4 mb-4">
        {call.direction === 'incoming' && call.status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={onDecline}
              aria-label="Decline call"
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center shadow-lg cursor-pointer"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={onAccept}
              aria-label="Accept call"
              className="w-14 h-14 rounded-full bg-[#00A884] hover:bg-[#008F72] flex items-center justify-center shadow-lg cursor-pointer"
            >
              <Phone className="w-6 h-6" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                micMuted ? 'bg-white text-[#111B21]' : 'bg-white/15 hover:bg-white/25'
              }`}
            >
              {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            {call.mode === 'video' && (
              <button
                type="button"
                onClick={toggleCam}
                aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  camOff ? 'bg-white text-[#111B21]' : 'bg-white/15 hover:bg-white/25'
                }`}
              >
                {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </button>
            )}
            <button
              type="button"
              onClick={onEnd}
              aria-label="End call"
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center shadow-lg cursor-pointer"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
