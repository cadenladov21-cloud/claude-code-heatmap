export type UsageTab = 'overview' | 'models'
export type UsageRange = 'all' | '30d' | '7d'

/** One local day: messages, tokens [input, output, cache write, cache read], per-hour messages, sessions started, per-model [messages, ...tokens]. */
export type UsageDay = {
  d: string
  m: number
  t: number[]
  h: number[]
  n: number
  x: Record<string, number[]>
}

export type UsageData = { today: string; days: UsageDay[] }

declare module 'claude-code' {
  interface PluginState {
    'usage-home': {
      tab: UsageTab
      range: UsageRange
      data: UsageData | null
      error: string
    }
  }
}
