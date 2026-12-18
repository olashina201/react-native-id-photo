import { useState } from 'react'
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { FaceCapture } from 'react-native-id-photo'
import type { CapturedPhoto, CaptureReport } from 'react-native-id-photo'

export default function App() {
  const [result, setResult] = useState<{
    photo: CapturedPhoto
    report: CaptureReport
  }>()

  if (result == null) {
    return (
      <FaceCapture
        onCapture={(photo, report) => setResult({ photo, report })}
        onError={(error) => console.error(error)}
      />
    )
  }

  // The measured values shown here are what you need for tuning the rules.
  return (
    <ScrollView contentContainerStyle={styles.result}>
      <Image source={{ uri: result.photo.uri }} style={styles.photo} />
      <Text style={styles.title}>
        {result.report.passed ? 'All checks passed' : 'Needs manual review'}
      </Text>
      {result.report.checks.map((check) => (
        <Text key={check.id} style={styles.row}>
          {check.passed ? '✓' : '✗'} {check.id}{'  '}
          {Object.entries(check.values)
            .map(([name, value]) => `${name} ${value.toFixed(3)}`)
            .join(', ')}
        </Text>
      ))}
      <Pressable
        style={styles.button}
        onPress={() => {
          // On the web the photo is a blob: URL that must be freed.
          if (Platform.OS === 'web') URL.revokeObjectURL(result.photo.uri)
          setResult(undefined)
        }}
      >
        <Text style={styles.buttonText}>Retake</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  result: { padding: 24, paddingTop: 72 },
  photo: { width: 240, height: 320, borderRadius: 12, alignSelf: 'center' },
  title: { fontSize: 20, fontWeight: '600', marginVertical: 16 },
  row: { fontSize: 13, marginBottom: 6 },
  button: {
    marginTop: 24,
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#111',
    alignItems: 'center',
  },
  buttonText: { color: '#FFF', fontSize: 16, fontWeight: '600' },
})
