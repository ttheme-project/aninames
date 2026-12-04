import fc from 'fast-check'

const span = (low: number, high: number) =>
  fc.integer({ min: low, max: high }).map((code) => String.fromCodePoint(code))

export const char = fc.oneof(
  { arbitrary: span(0x61, 0x7a), weight: 6 },
  { arbitrary: fc.constantFrom(' ', '-', '_', '(', ')', "'", '・', '1'), weight: 2 },
  { arbitrary: span(0xac00, 0xd7a3), weight: 4 },
  { arbitrary: span(0x3131, 0x3163), weight: 1 },
  { arbitrary: span(0x3041, 0x3096), weight: 3 },
  { arbitrary: span(0x30a1, 0x30fa), weight: 3 },
  { arbitrary: span(0x4e00, 0x9fa5), weight: 2 },
  { arbitrary: fc.constantFrom('\u0301', '\u0304', '\u3099', 'e\u0301', '\u014d', '\uff32', '\uff76'), weight: 1 },
  {
    arbitrary: fc.constantFrom('\u{d7ff}', '\u{e000}', '\u{fffd}', '\u{ffff}', '\u{10000}', '\u{1f600}', '\u{20000}'),
    weight: 1,
  },
)

export const text = (maxLength = 8) => fc.string({ unit: char, maxLength })

export const hangul = span(0xac00, 0xd7a3)

export const syllable = (initial: number, medial: number, final: number) =>
  String.fromCodePoint(0xac00 + initial * 588 + medial * 28 + final)
