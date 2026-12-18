import type { HintCode } from './types'

export type Messages = Record<HintCode, string>

export const DEFAULT_MESSAGES: Messages = {
  'no-face': 'Put your face in the circle',
  'many-faces': 'Only one person, please',
  'move-closer': 'Move closer',
  'move-back': 'Move back a little',
  'center-face': 'Centre your face in the circle',
  'look-straight': 'Look straight at the camera',
  'open-eyes': 'Open your eyes',
  'close-mouth': 'Close your mouth',
  'neutral-face': 'Keep a neutral face',
  'hold-still': 'Hold still…',
  checking: 'Checking your photo…',
  'too-dark': 'Too dark. Face a window or a light',
  'too-bright': 'Too bright. Move away from direct light',
  'uneven-light': 'Light is on one side. Turn to face it',
  blurry: 'Photo was blurry. Hold still',
  'busy-background': 'Stand in front of a plain wall',
  'dark-background': 'Stand in front of a lighter wall',
  'bare-shoulders': 'Wear a top that covers your shoulders',
  'photo-face-lost': 'You moved. Let’s try again',
}
