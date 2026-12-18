import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import type { LayoutChangeEvent } from 'react-native'
import {
  Camera,
  CommonResolutions,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
} from 'react-native-vision-camera'
import type { CameraRef } from 'react-native-vision-camera'
import {
  createFaceDetectorOutput,
  transformFacesToPreviewCoordinates,
  useImageFaceDetector,
} from 'react-native-vision-camera-face-detector'
import type { Face } from 'react-native-vision-camera-face-detector'
import { DEFAULT_MESSAGES } from './messages'
import { processPhoto } from './processPhoto'
import { DEFAULT_SEGMENTER_MODEL, loadSegmenter, segment } from './segmenter'
import type { TensorflowModel } from 'react-native-fast-tflite'
import type { FaceCaptureProps } from './props'
import { DEFAULT_RULES, evaluateFaces, HoldTimer } from './rules'
import type { CapturedPhoto, Check, Circle, HintCode } from './types'


export type { FaceCaptureProps }

const DETECTOR_OPTIONS = {
  performanceMode: 'accurate',
  minFaceSize: 0.1,
} as const
// ML Kit only outlines lips when it looks for one face, so the photo is
// checked twice: once for the face count, once for the expression.
const EXPRESSION_OPTIONS = {
  performanceMode: 'accurate',
  minFaceSize: 0.1,
  runContours: true,
  runClassifications: true,
} as const
const REJECTED_MS = 2000
const SCRIM = 2000

type Phase = 'live' | 'capturing' | 'rejected' | 'done'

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
  segmenterModel = DEFAULT_SEGMENTER_MODEL,
}: FaceCaptureProps): React.ReactElement {
  const { hasPermission, canRequestPermission, requestPermission } =
    useCameraPermission()
  const device = useCameraDevice('front')
  const isForeground = useIsForeground()

  const cameraRef = useRef<CameraRef>(null)
  const phase = useRef<Phase>('live')
  const isMounted = useRef(true)
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const liveChecks = useRef<Check[]>([])
  const rejections = useRef(0)

  const [hint, setHint] = useState<HintCode>('no-face')
  const [progress, setProgress] = useState(0)
  const [fallback, setFallback] = useState<{
    photo: CapturedPhoto
    checks: Check[]
  }>()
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
  const imageDetector = useImageFaceDetector(DETECTOR_OPTIONS)
  const expressionDetector = useImageFaceDetector(EXPRESSION_OPTIONS)

  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  // The background and clothing checks need the segmentation model. Don't
  // start capturing until it is loaded, or the photo couldn't be checked.
  const needsSegmenter = rules.checkBackground || rules.checkClothing
  const [segmenter, setSegmenter] = useState<TensorflowModel>()
  const [segmenterFailed, setSegmenterFailed] = useState(false)
  const [segmenterAttempt, setSegmenterAttempt] = useState(0)
  const segmenterKey =
    typeof segmenterModel === 'number' ? segmenterModel : segmenterModel.url
  useEffect(() => {
    if (!needsSegmenter) return
    let cancelled = false
    setSegmenterFailed(false)
    loadSegmenter(segmenterModel)
      .then((model) => {
        if (!cancelled) setSegmenter(model)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setSegmenterFailed(true)
        onErrorRef.current?.(error instanceof Error ? error : new Error(String(error)))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsSegmenter, segmenterKey, segmenterAttempt])
  const isModelReady = !needsSegmenter || segmenter != null
  const photoOutput = usePhotoOutput({
    targetResolution: CommonResolutions.FHD_4_3,
    containerFormat: 'jpeg',
  })

  useEffect(() => {
    if (!hasPermission && canRequestPermission) void requestPermission()
  }, [hasPermission, canRequestPermission, requestPermission])

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      clearTimeout(resumeTimer.current)
    }
  }, [])

  const isRunning = isActive && isForeground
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
    phase.current = 'capturing'
    const checksBefore = liveChecks.current
    setHint('checking')
    try {
      const photo = await photoOutput.capturePhoto(
        { flashMode: 'off', enableShutterSound: false },
        {},
      )
      const result = await processPhoto(
        photo,
        imageDetector,
        expressionDetector,
        (pixels) => {
          if (segmenter == null) throw new Error('Segmentation model is not loaded')
          return segment(segmenter, pixels)
        },
        rules,
        aspectRatio,
      )
      if (!isMounted.current) return

      const checks = [...checksBefore, ...result.evaluation.checks]
      if (result.photo != null && result.evaluation.passed) {
        phase.current = 'done'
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
        setFallback({ photo: result.photo, checks })
      }
      reject(result.evaluation.hint ?? 'photo-face-lost')
    } catch (error) {
      if (!isMounted.current) return
      onError?.(error instanceof Error ? error : new Error(String(error)))
      reject('photo-face-lost')
    } finally {
      holdTimer.reset()
      if (isMounted.current) setProgress(0)
    }
  }

  const handleFaces = (faces: Face[]) => {
    const camera = cameraRef.current
    if (phase.current !== 'live' || !isRunning || layout.width === 0) return
    if (!isModelReady) return
    if (camera?.preview == null) return

    const samples = transformFacesToPreviewCoordinates(faces, camera).map(
      (face) => ({
        bounds: face.bounds,
        yaw: face.yawAngle,
        pitch: face.pitchAngle,
        roll: face.rollAngle,
        leftEyeOpen: face.leftEyeOpenProbability,
        rightEyeOpen: face.rightEyeOpenProbability,
        // The live camera finds every face, so no lip contours here.
        smile: face.smilingProbability,
      }),
    )
    const evaluation = evaluateFaces(samples, circle, rules)
    const hold = holdTimer.update(evaluation.passed, Date.now())
    if (evaluation.passed) liveChecks.current = evaluation.checks

    setHint(evaluation.hint ?? 'hold-still')
    // Steps of 5% keep re-renders down.
    setProgress(Math.round(hold.progress * 20) / 20)
    if (hold.ready) void capture()
  }

  // The camera output must keep its identity between renders, or the camera
  // restarts. useFaceDetectorOutput() (v2.1.0) creates a new one every time,
  // so build it once and reach the latest callbacks through refs.
  const handleFacesRef = useRef(handleFaces)
  handleFacesRef.current = handleFaces
  const faceOutput = useMemo(
    () =>
      createFaceDetectorOutput({
        performanceMode: 'fast',
        runClassifications: true,
        minFaceSize: 0.15,
        autoMode: true,
        cameraFacing: 'front',
        outputResolution: 'preview',
        onFacesDetected: (faces) => handleFacesRef.current(faces),
        onError: (error) => onErrorRef.current?.(error),
      }),
    [],
  )
  const outputs = useMemo(
    () => [faceOutput, photoOutput],
    [faceOutput, photoOutput],
  )
  const handleCameraError = useCallback(
    (error: Error) => onErrorRef.current?.(error),
    [],
  )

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

  if (!hasPermission) {
    return (
      <View style={[styles.container, styles.centered, style]}>
        <Text style={styles.hint}>Camera access is needed for your photo</Text>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() =>
            canRequestPermission
              ? void requestPermission()
              : void Linking.openSettings()
          }
        >
          <Text style={styles.buttonText}>
            {canRequestPermission ? 'Allow camera' : 'Open settings'}
          </Text>
        </Pressable>
      </View>
    )
  }

  if (device == null) {
    return (
      <View style={[styles.container, styles.centered, style]}>
        <Text style={styles.hint}>No front camera found</Text>
      </View>
    )
  }

  const { cx, cy, radius } = circle
  const ringColor =
    progress > 0 || hint === 'checking' ? '#34D399' : '#FFFFFF'

  return (
    <View
      style={[styles.container, style]}
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout
        setLayout({ width, height })
      }}
    >
      <Camera
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        device={device}
        isActive={isRunning}
        outputs={outputs}
        resizeMode="cover"
        onError={handleCameraError}
      />
      {needsSegmenter && segmenter == null && (
        <View style={[StyleSheet.absoluteFill, styles.centered, styles.scrim]}>
          {segmenterFailed ? (
            <>
              <Text style={styles.hint}>Couldn't load the photo checks</Text>
              <Text style={styles.note}>Check your internet connection.</Text>
              <Pressable
                accessibilityRole="button"
                style={styles.button}
                onPress={() => setSegmenterAttempt((n) => n + 1)}
              >
                <Text style={styles.buttonText}>Try again</Text>
              </Pressable>
            </>
          ) : (
            <ActivityIndicator color="#FFF" size="large" />
          )}
        </View>
      )}
      {isModelReady && layout.width > 0 && (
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

function useIsForeground(): boolean {
  const [isForeground, setIsForeground] = useState(
    AppState.currentState !== 'background',
  )
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setIsForeground(state === 'active'),
    )
    return () => subscription.remove()
  }, [])
  return isForeground
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  footer: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  note: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 15,
    textAlign: 'center',
    marginTop: 8,
  },
  hint: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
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
