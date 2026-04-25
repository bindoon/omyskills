import { useState, useRef, useCallback } from 'react'
import { IPC } from '@shared/ipc-channels'
import type { StartRecordingPayload, StopRecordingResult } from '@shared/types'

export type RecordingPhase = 'idle' | 'recording' | 'stopping'

interface UseRecorderReturn {
  phase: RecordingPhase
  elapsedMs: number
  startRecording: (payload: StartRecordingPayload) => Promise<void>
  stopRecording: () => Promise<StopRecordingResult>
  error: string | null
}

export function useRecorder(): UseRecorderReturn {
  const [phase, setPhase] = useState<RecordingPhase>('idle')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const videoRecorder = useRef<MediaRecorder | null>(null)
  const audioRecorder = useRef<MediaRecorder | null>(null)
  const videoChunks = useRef<Blob[]>([])
  const audioChunks = useRef<Blob[]>([])
  const startTimestamp = useRef<number>(0)
  const elapsedInterval = useRef<ReturnType<typeof setInterval> | null>(null)
  const sessionId = useRef<string>('')
  const videoStreamRef = useRef<MediaStream | null>(null)
  const audioStreamRef = useRef<MediaStream | null>(null)

  const startRecording = useCallback(async (payload: StartRecordingPayload) => {
    setError(null)
    videoChunks.current = []
    audioChunks.current = []

    try {
      // ── Notify main process; it creates the session directory and returns sessionId
      const result = await window.api.invoke(IPC.START_RECORDING, payload) as { sessionId: string }
      sessionId.current = result.sessionId

      // ── Capture screen video stream (skipped in audio-only mode)
      if (!payload.audioOnly) {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            // @ts-ignore – Electron-specific constraint
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: payload.sourceId
            }
          }
        })
        videoStreamRef.current = videoStream

        // ── Start video MediaRecorder
        const videoMimeType = pickSupportedMimeType([
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=vp8',
          'video/webm'
        ])
        const vr = videoMimeType
          ? new MediaRecorder(videoStream, { mimeType: videoMimeType })
          : new MediaRecorder(videoStream)
        vr.ondataavailable = (e) => { if (e.data.size > 0) videoChunks.current.push(e.data) }
        vr.start(1000) // collect data every 1s
        videoRecorder.current = vr
      }

      // ── Capture microphone audio stream (separate)
      let audioStream: MediaStream | null = null
      if (payload.captureAudio) {
        try {
          audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
          audioStreamRef.current = audioStream
        } catch {
          console.warn('Microphone unavailable, recording without audio')
        }
      }

      // ── Unified base timestamp (shared reference for all streams and monitors)
      startTimestamp.current = Date.now()
      await window.api.invoke('recording:set-base-timestamp', {
        sessionId: result.sessionId,
        baseTimestamp: startTimestamp.current
      })

      // ── Start audio MediaRecorder
      if (audioStream) {
        const audioMimeType = pickSupportedMimeType([
          'audio/webm;codecs=opus',
          'audio/webm'
        ])
        const ar = audioMimeType
          ? new MediaRecorder(audioStream, { mimeType: audioMimeType })
          : new MediaRecorder(audioStream)
        ar.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.current.push(e.data) }
        ar.start(1000)
        audioRecorder.current = ar
      }

      setPhase('recording')
      setElapsedMs(0)
      elapsedInterval.current = setInterval(() => {
        setElapsedMs(Date.now() - startTimestamp.current)
      }, 500)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      setPhase('idle')
    }
  }, [])

  const stopRecording = useCallback(async (): Promise<StopRecordingResult> => {
    setPhase('stopping')
    if (elapsedInterval.current) {
      clearInterval(elapsedInterval.current)
      elapsedInterval.current = null
    }

    // ── Stop and collect video (null in audio-only mode)
    let videoBuffer: ArrayBuffer | null = null
    if (videoRecorder.current) {
      const videoBlob = await new Promise<Blob>((resolve) => {
        const recorder = videoRecorder.current!
        recorder.onstop = () => resolve(new Blob(videoChunks.current, { type: recorder.mimeType || 'video/webm' }))
        if (recorder.state === 'recording') recorder.requestData()
        recorder.stop()
      })
      videoBuffer = await videoBlob.arrayBuffer()
    }

    // ── Stop and collect audio
    let audioBlob: Blob | null = null
    if (audioRecorder.current) {
      audioBlob = await new Promise<Blob>((resolve) => {
        const recorder = audioRecorder.current!
        recorder.onstop = () => resolve(new Blob(audioChunks.current, { type: recorder.mimeType || 'audio/webm' }))
        if (recorder.state === 'recording') recorder.requestData()
        recorder.stop()
      })
    }

    stopTracks(videoStreamRef.current)
    stopTracks(audioStreamRef.current)

    const audioBuffer = audioBlob ? await audioBlob.arrayBuffer() : null

    const result = await window.api.invoke(IPC.STOP_RECORDING, {
      sessionId: sessionId.current,
      videoBuffer,
      audioBuffer,
      endTimestamp: Date.now()
    }) as StopRecordingResult

    videoRecorder.current = null
    audioRecorder.current = null
    videoStreamRef.current = null
    audioStreamRef.current = null
    setPhase('idle')
    return result
  }, [])

  return { phase, elapsedMs, startRecording, stopRecording, error }
}

function pickSupportedMimeType(candidates: string[]): string | undefined {
  return candidates.find((mimeType) => MediaRecorder.isTypeSupported(mimeType))
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop())
}
