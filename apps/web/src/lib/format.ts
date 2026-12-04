export const mmss = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

// Minutes into the day: "24:05" (five past midnight, the next day) is 00:05.
const ofDay = (hhmm: string) => ((toMin(hhmm) % 1440) + 1440) % 1440
const bare = (hhmm: string) => {
  const m = ofDay(hhmm)
  return `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')}`
}
const meridiem = (hhmm: string) => (ofDay(hhmm) < 720 ? 'AM' : 'PM')
export const clock = (hhmm: string) => `${bare(hhmm)} ${meridiem(hhmm)}`
export const timeRange = ([a, b]: [string, string]) =>
  meridiem(a) === meridiem(b) ? `${bare(a)}–${clock(b)}` : `${clock(a)}–${clock(b)}`
