// Canonical control mappings for all input types.
// The pause screen and any future controller config UI read from here.

export const CONTROLS_MAP = {
  keyboard: [
    {
      section: 'Driving',
      bindings: [
        { key: 'W / ↑',     action: 'Throttle' },
        { key: 'S / ↓',     action: 'Brake' },
        { key: 'A / ←',     action: 'Steer Left' },
        { key: 'D / →',     action: 'Steer Right' },
        { key: 'E',          action: 'ERS Deploy' },
        { key: 'X',          action: 'ERS Recharge (Lift & Coast)' },
        { key: 'Q',          action: 'Pit Limiter' },
        { key: 'Shift',  action: 'Boost / Attack Mode' },
        { key: 'Space',  action: 'Handbrake' },
      ],
    },
    {
      section: 'Session',
      bindings: [
        { key: 'Esc',          action: 'Pause / Resume' },
        { key: 'R (hold 1s)', action: 'Reset Car' },
        { key: 'I',           action: 'Pit Request' },
      ],
    },
    {
      section: 'Camera',
      bindings: [
        { key: 'C',      action: 'Cycle Camera' },
        { key: 'F / Z',  action: 'Look Back' },
        { key: 'V',      action: 'Broadcast Camera' },
        { key: 'H',      action: 'Toggle HUD' },
      ],
    },
    {
      section: 'Audio',
      bindings: [
        { key: 'Shift+M', action: 'Toggle Mute' },
      ],
    },
  ],

  ps5: [
    {
      section: 'Driving',
      bindings: [
        { key: 'R2',          action: 'Throttle' },
        { key: 'L2',          action: 'Brake' },
        { key: 'Left Stick',  action: 'Steering' },
        { key: '×',  action: 'ERS Deploy' },
        { key: '□',  action: 'Pit Limiter' },
      ],
    },
    {
      section: 'Camera & UI',
      bindings: [
        { key: 'R1',         action: 'Cycle Camera' },
        { key: 'R3 (hold)',  action: 'Look Back' },
      ],
    },
    {
      section: 'Session',
      bindings: [
        { key: 'Options',           action: 'Pause / Resume' },
        { key: 'Options (hold 1s)', action: 'Reset Car' },
        { key: '△ (hold)',          action: 'Exit Session' },
      ],
    },
  ],

  xbox: [
    {
      section: 'Driving',
      bindings: [
        { key: 'RT',          action: 'Throttle' },
        { key: 'LT',          action: 'Brake' },
        { key: 'Left Stick',  action: 'Steering' },
        { key: 'A',  action: 'ERS Deploy' },
        { key: 'X',  action: 'Pit Limiter' },
      ],
    },
    {
      section: 'Camera & UI',
      bindings: [
        { key: 'RB',         action: 'Cycle Camera' },
        { key: 'R3 (hold)',  action: 'Look Back' },
      ],
    },
    {
      section: 'Session',
      bindings: [
        { key: 'Menu',            action: 'Pause / Resume' },
        { key: 'Menu (hold 1s)', action: 'Reset Car' },
        { key: 'Y (hold)',       action: 'Exit Session' },
      ],
    },
  ],

  wheel: [
    {
      section: 'Driving',
      bindings: [
        { key: 'Wheel',              action: 'Steering' },
        { key: 'Throttle Pedal',    action: 'Throttle' },
        { key: 'Brake Pedal',       action: 'Brake' },
        { key: 'Right Paddle (+)',  action: 'ERS Deploy' },
        { key: 'Left Paddle (−)',    action: 'Pit Limiter' },
      ],
    },
    {
      section: 'Controls',
      bindings: [
        { key: 'Buttons 1–3',  action: 'Cycle Camera' },
      ],
    },
  ],
};
