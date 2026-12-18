import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import type { LayoutChangeEvent } from 'react-native'
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from './vendor/tasks-vision'
import type { FaceLandmarkerResult } from './vendor/tasks-vision'
import { toFaceSample } from './landmarks'
import { DEFAULT_MESSAGES } from './messages'
import { processPhoto } from './processPhoto.web'
import type { FaceCaptureProps } from './props'
import { DEFAULT_RULES, evaluateFaces, HoldTimer } from './rules'
import type { CapturedPhoto, Check, Circle, HintCode } from './types'

export type { FaceCaptureProps }

const MEDIAPIPE_VERSION = '1.4.0'
const DEFAULT_WASM_PATH = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`
const DEFAULT_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
// Labels background, hair, body skin, face skin and clothes. ~16 MB.
const DEFAULT_SEGMENTER_PATH =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'
const REJECTED_MS = 2000
const SCRIM = 2000

type Phase = 'live' | 'capturing' | 'rejected' | 'done'
type CameraState =
  | { status: 'starting' }
  | { status: 'ready' }
  | { status: 'denied' }
  | { status: 'unavailable'; message: string }

/**
 * Web version of FaceCapture: getUserMedia for the camera and MediaPipe's
 * FaceLandmarker for detection. Same props, rules and report as on phones.
 * Needs a secure context: localhost, or HTTPS.
 */
export function FaceCapture({
  onCapture,
  onError,
  rules: ruleOverrides,
  messages,
  holdMs = 800,
  aspectRatio = 3 / 4,
  allowOverrideAfter = 4,
  isActive = true,
  style,
  webAssets,
}: FaceCaptureProps): React.ReactElement {
  const isVisible = usePageVisible()
  const isRunning = isActive && isVisible

  const videoRef = useRef<HTMLVideoElement>(null)
  const phase = useRef<Phase>('live')
  const isMounted = useRef(true)
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const liveChecks = useRef<Check[]>([])
  const rejections = useRef(0)
  const lastTimestamp = useRef(0)

  const [camera, setCamera] = useState<CameraState>({ status: 'starting' })
  const [attempt, setAttempt] = useState(0)
  const [models, setModels] = useState<{
    landmarker: FaceLandmarker
    segmenter: ImageSegmenter
  }>()
  const landmarker = models?.landmarker
  const [hint, setHint] = useState<HintCode>('no-face')
  const [progress, setProgress] = useState(0)
  const [fallback, setFallback] = useState<{
    photo: CapturedPhoto
    checks: Check[]
  }>()
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  const [layout, setLayout] = useState({ width: 0, height: 0 })

  const circle = useMemo<Circle>(
    () => ({
      cx: layout.width / 2,
      cy: layout.height * 0.42,
      radius: Math.min(layout.width * 0.42, layout.height * 0.32),
    }),
    [layout],
  )
  const rules = { ...DEFAULT_RULES, ...ruleOverrides }
  const text = { ...DEFAULT_MESSAGES, ...messages }
  const holdTimer = useMemo(() => new HoldTimer(holdMs), [holdMs])

  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const report = (error: unknown) =>
    onErrorRef.current?.(error instanceof Error ? error : new Error(String(error)))

  /** MediaPipe needs strictly increasing timestamps in VIDEO mode. */
  const nextTimestamp = () => {
    lastTimestamp.current = Math.max(performance.now(), lastTimestamp.current + 1)
    return lastTimestamp.current
  }

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      clearTimeout(resumeTimer.current)
      // An unsubmitted fallback photo is never handed over, so free it.
      if (fallbackRef.current != null && phase.current !== 'done') {
        URL.revokeObjectURL(fallbackRef.current.photo.uri)
      }
    }
  }, [])

  // Load the models once. GPU is much faster but not available everywhere.
  const wasmPath = webAssets?.wasmPath ?? DEFAULT_WASM_PATH
  const modelPath = webAssets?.modelPath ?? DEFAULT_MODEL_PATH
  const segmenterPath = webAssets?.segmenterPath ?? DEFAULT_SEGMENTER_PATH
  useEffect(() => {
    let cancelled = false
    const loaded: { close(): void }[] = []
    const withFallback = async <T extends { close(): void }>(
      create: (delegate: 'GPU' | 'CPU') => Promise<T>,
    ): Promise<T> => {
      const instance = await create('GPU').catch(() => create('CPU'))
      // Unmounted while loading: the cleanup below has already run.
      if (cancelled) instance.close()
      else loaded.push(instance)
      return instance
    }
    const load = async () => {
      const fileset = await FilesetResolver.forVisionTasks(wasmPath)
      const [nextLandmarker, nextSegmenter] = await Promise.all([
        withFallback((delegate) =>
          FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: modelPath, delegate },
            runningMode: 'VIDEO',
            numFaces: 2,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          }),
        ),
        withFallback((delegate) =>
          ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: segmenterPath, delegate },
            runningMode: 'IMAGE',
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          }),
        ),
      ])
      if (!cancelled) {
        setModels({ landmarker: nextLandmarker, segmenter: nextSegmenter })
      }
    }
    load().catch((error) => {
      if (cancelled) return
      report(error)
      setCamera({ status: 'unavailable', message: 'Could not load face detection' })
    })
    return () => {
      cancelled = true
      for (const instance of loaded) instance.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wasmPath, modelPath, segmenterPath])

  // Start the camera while running; stop it (and its light) otherwise.
  useEffect(() => {
    if (!isRunning) return
    const video = videoRef.current
    if (navigator.mediaDevices?.getUserMedia == null) {
      setCamera({
        status: 'unavailable',
        message: 'The camera needs a secure page (HTTPS or localhost)',
      })
      return
    }
    let cancelled = false
    let stream: MediaStream | undefined
    setCamera({ status: 'starting' })
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      })
      .then(async (result) => {
        stream = result
        if (cancelled || video == null) {
          result.getTracks().forEach((track) => track.stop())
          return
        }
        video.srcObject = result
        await video.play()
        if (!cancelled) setCamera({ status: 'ready' })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const name = error instanceof DOMException ? error.name : ''
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setCamera({ status: 'denied' })
        } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
          setCamera({ status: 'unavailable', message: 'No front camera found' })
        } else {
          report(error)
          setCamera({ status: 'unavailable', message: 'Could not start the camera' })
        }
      })
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
      if (video != null) video.srcObject = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, attempt])

  useEffect(() => {
    holdTimer.reset()
    setProgress(0)
  }, [isRunning, holdTimer])

  const reject = (nextHint: HintCode) => {
    phase.current = 'rejected'
    setHint(nextHint)
    resumeTimer.current = setTimeout(() => {
      if (phase.current === 'rejected') phase.current = 'live'
    }, REJECTED_MS)
  }

  const capture = async () => {
    const video = videoRef.current
    if (video == null || models == null) return
    const { landmarker, segmenter } = models
    phase.current = 'capturing'
    const checksBefore = liveChecks.current
    setHint('checking')
    try {
      // The raw frame is un-mirrored and upright, unlike the preview.
      const frame = document.createElement('canvas')
      frame.width = video.videoWidth
      frame.height = video.videoHeight
      const ctx = frame.getContext('2d')
      if (ctx == null) throw new Error('Canvas 2D is not available')
      ctx.drawImage(video, 0, 0)

      const result = await processPhoto(
        frame,
        (canvas) => {
          const found = landmarker.detectForVideo(canvas, nextTimestamp())
          // Same size and not mirrored: bounds stay in the canvas's pixels.
          return found.faceLandmarks.map((landmarks, index) =>
            toFaceSample(
              landmarks,
              found.facialTransformationMatrixes?.[index]?.data,
              found.faceBlendshapes?.[index]?.categories,
              canvas,
              canvas,
              false,
            ),
          )
        },
        (canvas) => {
          const result = segmenter.segment(canvas)
          try {
            const mask = result.categoryMask
            if (mask == null) throw new Error('Segmenter returned no mask')
            // Copy: the mask's memory is freed by close().
            return {
              data: new Uint8Array(mask.getAsUint8Array()),
              width: mask.width,
              height: mask.height,
            }
          } finally {
            result.close()
          }
        },
        rules,
        aspectRatio,
      )
      if (!isMounted.current) {
        if (result.photo != null) URL.revokeObjectURL(result.photo.uri)
        return
      }

      const checks = [...checksBefore, ...result.evaluation.checks]
      if (result.photo != null && result.evaluation.passed) {
        phase.current = 'done'
        if (fallbackRef.current != null) {
          URL.revokeObjectURL(fallbackRef.current.photo.uri)
        }
        onCapture(result.photo, {
          passed: true,
          overridden: false,
          attempts: rejections.current + 1,
          checks,
        })
        return
      }

      rejections.current++
      if (
        result.photo != null &&
        allowOverrideAfter > 0 &&
        rejections.current >= allowOverrideAfter
      ) {
        if (fallbackRef.current != null) {
          URL.revokeObjectURL(fallbackRef.current.photo.uri)
        }
        setFallback({ photo: result.photo, checks })
      } else if (result.photo != null) {
        URL.revokeObjectURL(result.photo.uri)
      }
      reject(result.evaluation.hint ?? 'photo-face-lost')
    } catch (error) {
      if (!isMounted.current) return
      report(error)
      reject('photo-face-lost')
    } finally {
      holdTimer.reset()
      if (isMounted.current) setProgress(0)
    }
  }

  const handleResult = (result: FaceLandmarkerResult, video: HTMLVideoElement) => {
    if (phase.current !== 'live' || !isRunning || layout.width === 0) return
    const frame = { width: video.videoWidth, height: video.videoHeight }
    const samples = result.faceLandmarks.map((landmarks, index) =>
      toFaceSample(
        landmarks,
        result.facialTransformationMatrixes?.[index]?.data,
        result.faceBlendshapes?.[index]?.categories,
        frame,
        layout,
        true,
      ),
    )
    const evaluation = evaluateFaces(samples, circle, rules)
    const hold = holdTimer.update(evaluation.passed, Date.now())
    if (evaluation.passed) liveChecks.current = evaluation.checks

    setHint(evaluation.hint ?? 'hold-still')
    // Steps of 5% keep re-renders down.
    setProgress(Math.round(hold.progress * 20) / 20)
    if (hold.ready) void capture()
  }
  const handleResultRef = useRef(handleResult)
  handleResultRef.current = handleResult

  // Detect on every new video frame.
  useEffect(() => {
    if (!isRunning || landmarker == null || camera.status !== 'ready') return
    let frameId = 0
    let lastTime = -1
    const tick = () => {
      frameId = requestAnimationFrame(tick)
      const video = videoRef.current
      if (video == null || video.readyState < 2) return
      if (video.currentTime === lastTime || phase.current !== 'live') return
      lastTime = video.currentTime
      try {
        handleResultRef.current(
          landmarker.detectForVideo(video, nextTimestamp()),
          video,
        )
      } catch (error) {
        cancelAnimationFrame(frameId)
        report(error)
      }
    }
    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, landmarker, camera.status])

  const submitFallback = () => {
    if (fallback == null || phase.current === 'done') return
    phase.current = 'done'
    clearTimeout(resumeTimer.current)
    onCapture(fallback.photo, {
      passed: false,
      overridden: true,
      attempts: rejections.current,
      checks: fallback.checks,
    })
  }

  const isReady = camera.status === 'ready' && landmarker != null
  const { cx, cy, radius } = circle
  const ringColor = progress > 0 || hint === 'checking' ? '#34D399' : '#FFFFFF'

  return (
    <View
      style={[styles.container, style]}
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout
        setLayout({ width, height })
      }}
    >
      {/* Always mounted so the stream has somewhere to go. Mirrored like a selfie. */}
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: 'scaleX(-1)',
          visibility: camera.status === 'ready' ? 'visible' : 'hidden',
        }}
      />

      {camera.status === 'denied' && (
        <View style={[StyleSheet.absoluteFill, styles.centered]}>
          <Text style={styles.hint}>Camera access is needed for your photo</Text>
          <Text style={styles.note}>
            Allow the camera in your browser's address bar, then try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.button}
            onPress={() => setAttempt((n) => n + 1)}
          >
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      )}

      {camera.status === 'unavailable' && (
        <View style={[StyleSheet.absoluteFill, styles.centered]}>
          <Text style={styles.hint}>{camera.message}</Text>
        </View>
      )}

      {camera.status !== 'denied' && camera.status !== 'unavailable' && !isReady && (
        <View style={[StyleSheet.absoluteFill, styles.centered]}>
          <ActivityIndicator color="#FFF" size="large" />
        </View>
      )}

      {isReady && layout.width > 0 && (
        <>
          {/* A huge round border dims everything except the circle. */}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: cx - radius - SCRIM,
              top: cy - radius - SCRIM,
              width: (radius + SCRIM) * 2,
              height: (radius + SCRIM) * 2,
              borderRadius: radius + SCRIM,
              borderWidth: SCRIM,
              borderColor: 'rgba(0,0,0,0.6)',
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: cx - radius,
              top: cy - radius,
              width: radius * 2,
              height: radius * 2,
              borderRadius: radius,
              borderWidth: 4,
              borderColor: ringColor,
            }}
          />
          <View style={[styles.footer, { top: cy + radius + 24 }]}>
            <Text accessibilityLiveRegion="polite" style={styles.hint}>
              {text[hint]}
            </Text>
            <View style={styles.track}>
              <View style={[styles.bar, { width: `${progress * 100}%` }]} />
            </View>
            {fallback != null && (
              <Pressable
                accessibilityRole="button"
                style={styles.button}
                onPress={submitFallback}
              >
                <Text style={styles.buttonText}>Use my last photo</Text>
              </Pressable>
            )}
          </View>
        </>
      )}
    </View>
  )
}

function usePageVisible(): boolean {
  const [isVisible, setIsVisible] = useState(
    typeof document === 'undefined' || document.visibilityState !== 'hidden',
  )
  useEffect(() => {
    const update = () => setIsVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return isVisible
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  footer: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  hint: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
  },
  note: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 15,
    textAlign: 'center',
    marginTop: 8,
  },
  track: {
    width: 160,
    height: 4,
    borderRadius: 2,
    marginTop: 16,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  bar: { height: 4, backgroundColor: '#34D399' },
  button: {
    marginTop: 24,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 24,
    borderRadius: 24,
    backgroundColor: '#FFF',
  },
  buttonText: { color: '#111', fontSize: 16, fontWeight: '600' },
})
