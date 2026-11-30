import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { UsageData, UsageDay, UsageRange, UsageTab } from '../types'

const PANE = 'usage-home'
const TITLE = 'Usage'
const REFRESH_MS = 5 * 60 * 1000
// The Little Prince runs about 17,000 words, roughly 22,000 tokens.
const LITTLE_PRINCE_TOKENS = 22_000

const tabAtom = atom({ plugin: 'usage-home', key: 'tab' } as const, 'overview')
const rangeAtom = atom({ plugin: 'usage-home', key: 'range' } as const, 'all')
const dataAtom = atom({ plugin: 'usage-home', key: 'data' } as const, null)
const errorAtom = atom({ plugin: 'usage-home', key: 'error' } as const, '')

type ModelRow = { name: string; messages: number; tokens: number; cacheRead: number }

type Stats = {
  sessions: number
  messages: number
  tokens: number
  activeDays: number
  currentStreak: number
  longestStreak: number
  peakHour: number | null
  models: ModelRow[]
  inRange: UsageDay[]
}

/** A `YYYY-MM-DD` day as a UTC date, `n` days later. */
function utcDate(date: string, n = 0): Date {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n))
}

function addDays(date: string, n: number): string {
  return utcDate(date, n).toISOString().slice(0, 10)
}

function weekday(date: string): number {
  return utcDate(date).getUTCDay()
}

function cutoffFor(data: UsageData, range: UsageRange): string {
  if (range === 'all') return ''
  return addDays(data.today, range === '30d' ? -29 : -6)
}

function shortModel(model: string): string {
  return model.replace(/^claude-/, '').replace(/-\d{8}$/, '')
}

function computeStats(data: UsageData, range: UsageRange): Stats {
  const cutoff = cutoffFor(data, range)
  const inRange = data.days.filter(day => day.d >= cutoff)
  const hours = new Array<number>(24).fill(0)
  const byModel = new Map<string, ModelRow>()
  let sessions = 0
  let messages = 0
  let tokens = 0

  for (const day of inRange) {
    sessions += day.n
    messages += day.m
    const [input = 0, output = 0, cacheWrite = 0, cacheRead = 0] = day.t
    tokens += input + output + cacheWrite + cacheRead
    day.h.forEach((count, hour) => (hours[hour] = (hours[hour] ?? 0) + count))
    for (const [model, v] of Object.entries(day.x)) {
      const [count = 0, mIn = 0, mOut = 0, mWrite = 0, mRead = 0] = v
      const name = shortModel(model)
      const row = byModel.get(name) ?? { name, messages: 0, tokens: 0, cacheRead: 0 }
      row.messages += count
      row.tokens += mIn + mOut + mWrite + mRead
      row.cacheRead += mRead
      byModel.set(name, row)
    }
  }

  const active = new Set(inRange.filter(day => day.m > 0).map(day => day.d))
  let longestStreak = 0
  let run = 0
  let prev = ''
  for (const date of [...active].sort()) {
    run = prev && addDays(prev, 1) === date ? run + 1 : 1
    longestStreak = Math.max(longestStreak, run)
    prev = date
  }

  // The current streak counts back from today, or from yesterday when today has no use yet.
  const everActive = new Set(data.days.filter(day => day.m > 0).map(day => day.d))
  let cursor = everActive.has(data.today) ? data.today : addDays(data.today, -1)
  let currentStreak = 0
  while (everActive.has(cursor)) {
    currentStreak += 1
    cursor = addDays(cursor, -1)
  }

  const peak = Math.max(...hours)
  return {
    sessions,
    messages,
    tokens,
    activeDays: active.size,
    currentStreak,
    longestStreak,
    peakHour: peak > 0 ? hours.indexOf(peak) : null,
    models: [...byModel.values()].sort((a, b) => b.messages - a.messages),
    inRange,
  }
}

function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`
  return n.toLocaleString('en-US')
}

function hourLabel(hour: number | null): string {
  if (hour === null) return '—'
  const h = hour % 12 === 0 ? 12 : hour % 12
  return `${h} ${hour < 12 ? 'AM' : 'PM'}`
}

function prettyDate(date: string): string {
  return utcDate(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function tiles(stats: Stats): [string, string][] {
  return [
    ['Sessions', compact(stats.sessions)],
    ['Messages', stats.messages.toLocaleString('en-US')],
    ['Total tokens', compact(stats.tokens)],
    ['Active days', String(stats.activeDays)],
    ['Current streak', `${stats.currentStreak}d`],
    ['Longest streak', `${stats.longestStreak}d`],
    ['Peak hour', hourLabel(stats.peakHour)],
    ['Favorite model', stats.models[0]?.name ?? '—'],
  ]
}

type Cell = { date: string; messages: number; isInRange: boolean; isFuture: boolean }

/** Weeks of days, oldest first, each a column from Sunday to Saturday. */
function heatmapWeeks(data: UsageData, range: UsageRange): Cell[][] {
  const byDate = new Map(data.days.map(day => [day.d, day.m]))
  const cutoff = cutoffFor(data, range)
  const first = data.days[0]?.d ?? data.today
  let weeks = 26
  if (range === 'all') {
    const span = Math.ceil((Date.parse(data.today) - Date.parse(first)) / 86_400_000 / 7) + 1
    weeks = Math.min(53, Math.max(26, span))
  }
  const lastSunday = addDays(data.today, -weekday(data.today))
  const start = addDays(lastSunday, -7 * (weeks - 1))
  const columns: Cell[][] = []
  for (let w = 0; w < weeks; w++) {
    const column: Cell[] = []
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, w * 7 + d)
      column.push({
        date,
        messages: byDate.get(date) ?? 0,
        isInRange: date >= cutoff,
        isFuture: date > data.today,
      })
    }
    columns.push(column)
  }
  return columns
}

function level(messages: number, max: number): number {
  if (messages <= 0 || max <= 0) return 0
  return Math.min(4, Math.max(1, Math.ceil((4 * messages) / max)))
}

// Mid-tone fills that read on the app's light and dark themes alike.
const EMPTY_FILL = 'rgba(128,128,128,0.16)'
const LEVEL_FILLS = ['', '#a9c4f2', '#7ea4ea', '#5686df', '#3366cc']

const WIDTH = 664

function heatmapSvg(data: UsageData, range: UsageRange): string {
  const weeks = heatmapWeeks(data, range)
  const gap = 4
  const cell = Math.min(22, (WIDTH - gap * (weeks.length - 1)) / weeks.length)
  const width = weeks.length * cell + (weeks.length - 1) * gap
  const height = 7 * cell + 6 * gap
  const max = Math.max(1, ...weeks.flat().filter(c => c.isInRange).map(c => c.messages))
  const parts: string[] = []

  weeks.forEach((column, w) => {
    column.forEach((c, d) => {
      if (c.isFuture) return
      const lv = level(c.messages, max)
      const fill = lv === 0 ? EMPTY_FILL : LEVEL_FILLS[lv]
      const opacity = c.isInRange ? '' : ' opacity="0.3"'
      const tip = `${prettyDate(c.date)}: ${c.messages.toLocaleString('en-US')} messages`
      parts.push(
        `<rect x="${(w * (cell + gap)).toFixed(1)}" y="${(d * (cell + gap)).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="3" fill="${fill}"${opacity}><title>${escapeXml(tip)}</title></rect>`,
      )
    })
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width.toFixed(1)} ${height.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}">${parts.join('')}</svg>`
}

function shareBarSvg(share: number): string {
  const filled = Math.max(4, WIDTH * share).toFixed(1)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} 8" width="${WIDTH}" height="8"><rect width="${WIDTH}" height="8" rx="4" fill="${EMPTY_FILL}"/><rect width="${filled}" height="8" rx="4" fill="${LEVEL_FILLS[3]}"/></svg>`
}

function footnote(stats: Stats): string {
  const times = Math.round(stats.tokens / LITTLE_PRINCE_TOKENS)
  return times >= 2
    ? `You've used ~${times.toLocaleString('en-US')}× more tokens than The Little Prince.`
    : 'Not much usage in this range yet.'
}

const TERMINAL_LEVELS = ['#3a3a38', '#b7cdf3', '#8eaeec', '#6491e2', '#386dd2']

async function refresh($: EngineInterface) {
  try {
    const ran = await $.process.run(['/usr/bin/python3', '-I', `${$.plugin.root}/hooks/scan.py`], {
      timeoutMs: 120_000,
    })
    if (ran.exitCode !== 0) {
      await update($, errorAtom, () => ran.stderr.trim().split('\n').pop() || 'The usage scan failed.')
      return
    }
    const data = JSON.parse(ran.stdout) as UsageData
    await update($, dataAtom, () => data)
    await update($, errorAtom, () => '')
  } catch (err) {
    await update($, errorAtom, () => String(err))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-home',
      description: 'Open the usage stats panel (sessions, tokens, streaks, heatmap)',
    })
    $.clock.after(0, () => void refresh($))
    $.clock.every(REFRESH_MS, () => void refresh($))
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'usage-home' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)

    return { text: 'Usage panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const tab = (await read($, tabAtom)) as UsageTab
    const range = (await read($, rangeAtom)) as UsageRange
    const data = (await read($, dataAtom)) as UsageData | null
    const error = (await read($, errorAtom)) as string

    const status = !data ? (error ? `Couldn't read usage: ${error}` : 'Reading your transcripts…') : ''
    const stats = data ? computeStats(data, range) : null

    if (e.surface === 'terminal') {
      const { Box, Text, Button } = $.ui.resolve(e)
      const weeks = data ? heatmapWeeks(data, range).slice(-26) : []
      const max = Math.max(1, ...weeks.flat().filter(c => c.isInRange).map(c => c.messages))
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            <Button key="tab-overview" label="Overview" variant={tab === 'overview' ? 'primary' : undefined} onPress={() => update($, tabAtom, () => 'overview')} />
            <Button key="tab-models" label="Models" variant={tab === 'models' ? 'primary' : undefined} onPress={() => update($, tabAtom, () => 'models')} />
            <Text dimColor>│</Text>
            {(['all', '30d', '7d'] as const).map(r => (
              <Button key={`range-${r}`} label={r === 'all' ? 'All' : r} variant={range === r ? 'primary' : undefined} onPress={() => update($, rangeAtom, () => r)} />
            ))}
          </Box>
          {status && <Text dimColor>{status}</Text>}
          {stats && tab === 'overview' &&
            tiles(stats).map(([label, value]) => (
              <Text>
                <Text dimColor>{label.padEnd(16)}</Text>
                <Text bold>{value}</Text>
              </Text>
            ))}
          {stats && tab === 'overview' && (
            <Box flexDirection="column">
              {[0, 1, 2, 3, 4, 5, 6].map(d => (
                <Text>
                  {weeks.map(column => {
                    const c = column[d]
                    if (!c || c.isFuture) return <Text> </Text>
                    return <Text color={TERMINAL_LEVELS[level(c.messages, max)]} dimColor={!c.isInRange}>■</Text>
                  })}
                </Text>
              ))}
            </Box>
          )}
          {stats && tab === 'models' &&
            stats.models.map(m => (
              <Text>
                <Text bold>{m.name.padEnd(22)}</Text>
                <Text dimColor>
                  {m.messages.toLocaleString('en-US')} msgs · {compact(m.tokens)} tokens
                </Text>
              </Text>
            ))}
        </Box>
      )
    }

    const { Box, Text, Button, Svg } = $.ui.resolve(e)
    const statTiles = stats ? tiles(stats) : []
    const totalMessages = stats?.models.reduce((sum, m) => sum + m.messages, 0) || 1

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between" flexWrap="wrap" gap={1}>
          <Box flexDirection="row" gap={1}>
            <Button key="tab-overview" label="Overview" variant={tab === 'overview' ? 'primary' : undefined} onPress={() => update($, tabAtom, () => 'overview')} />
            <Button key="tab-models" label="Models" variant={tab === 'models' ? 'primary' : undefined} onPress={() => update($, tabAtom, () => 'models')} />
          </Box>
          <Box flexDirection="row" gap={1}>
            {(['all', '30d', '7d'] as const).map(r => (
              <Button key={`range-${r}`} label={r === 'all' ? 'All' : r} variant={range === r ? 'primary' : undefined} onPress={() => update($, rangeAtom, () => r)} />
            ))}
            <Button key="refresh" label="↻" dimColor onPress={() => refresh($)} />
          </Box>
        </Box>
        {status && <Text dimColor>{status}</Text>}
        {stats && data && tab === 'overview' && (
          <Box flexDirection="column" gap="sm">
            {[statTiles.slice(0, 4), statTiles.slice(4)].map((row, i) => (
              <Box key={`tiles-${i}`} flexDirection="row" gap="sm">
                {row.map(([label, value]) => (
                  <Box key={`tile-${label}`} flexDirection="column" flexGrow={1} width="25%" paddingX="sm" paddingY="xs" borderStyle="round" borderDimColor>
                    <Text dimColor size="footnote">{label}</Text>
                    <Text weight="semibold" tabular>{value}</Text>
                  </Box>
                ))}
              </Box>
            ))}
            <Svg source={heatmapSvg(data, range)} alt={`Daily activity heatmap, ${stats.activeDays} active days`} isInteractive />
            <Text dimColor size="footnote">{footnote(stats)}</Text>
          </Box>
        )}
        {stats && tab === 'models' && stats.models.length === 0 && <Text dimColor>No model usage in this range.</Text>}
        {stats && tab === 'models' && (
          <Box flexDirection="column" gap="md">
            {stats.models.map(m => (
              <Box key={`model-${m.name}`} flexDirection="column" gap="xs">
                <Box flexDirection="row" justifyContent="space-between" flexWrap="wrap" columnGap="sm">
                  <Text weight="semibold">{m.name}</Text>
                  <Text dimColor tabular size="footnote">
                    {m.messages.toLocaleString('en-US')} msgs · {compact(m.tokens)} tokens ({compact(m.cacheRead)} cache reads)
                  </Text>
                </Box>
                <Svg source={shareBarSvg(m.messages / totalMessages)} alt={`${Math.round((100 * m.messages) / totalMessages)}% of messages`} />
              </Box>
            ))}
          </Box>
        )}
        {data && error &&<Text dimColor>Last refresh failed: {error}</Text>}
      </Box>
    )
  })
}
