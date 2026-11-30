import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'usage-home',
  component: 'Pane',
  requestId: 'usage-home',
  props: {
    title: 'Usage',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const hours = (peak: number, n: number) => Array.from({ length: 24 }, (_, h) => (h === peak ? n : 0))

const SAMPLE = {
  today: '2026-10-27',
  days: [
    { d: '2026-09-01', m: 10, t: [100, 200, 300, 9000], h: hours(15, 10), n: 2, x: { 'claude-fable-5-1': [5, 100, 200, 300, 9000] } },
    { d: '2026-10-25', m: 4, t: [10, 20, 30, 900], h: hours(9, 4), n: 1, x: { 'claude-opus-5-5': [2, 10, 20, 30, 900] } },
    { d: '2026-10-26', m: 6, t: [10, 20, 30, 900], h: hours(15, 6), n: 1, x: { 'claude-opus-5-5': [3, 10, 20, 30, 900] } },
    { d: '2026-10-27', m: 2, t: [10, 20, 30, 900], h: hours(15, 2), n: 1, x: { 'claude-opus-5-5': [1, 10, 20, 30, 900] } },
  ],
}

test('the panel shows stats from the scan on desktop and terminal', async ($, on) => {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'usage-home' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(SAMPLE), stderr: '' } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(1)

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const value = async (label: string) => {
    const tile = await desktop.find({ key: `tile-${label}` })
    return JSON.stringify(tile)
  }
  expect(await desktop.find({ type: 'Svg' })).toBeDefined()
  expect(await value('Sessions')).toContain('"5"')
  expect(await value('Current streak')).toContain('3d')
  expect(await value('Peak hour')).toContain('3 PM')
  expect(await value('Favorite model')).toContain('opus-5-5')

  await desktop.press({ key: 'range-7d' })
  expect(await value('Sessions')).toContain('"3"')
  await desktop.press({ key: 'tab-models' })
  expect(await desktop.find({ type: 'Text', text: /opus-5-5/ })).toBeDefined()
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /opus-5-5/ })).toBeDefined()
  await terminal.unmount()
})
