import { describe, expect, it } from 'vitest'
import { pct, tone } from './format'

describe('format', () => {
  it('pct redondea y no divide entre cero', () => {
    expect(pct(2, 3)).toBe(67)
    expect(pct(0, 0)).toBe(0)
  })

  it('tone usa verde desde 7, ámbar desde el aprobado y gris sin nota', () => {
    expect(tone(7.5)).toBe('good')
    expect(tone(5)).toBe('warn')
    expect(tone(4.9)).toBe('bad')
    expect(tone(null)).toBe('muted')
  })
})

describe('acierto acumulado', () => {
  it('suma aciertos y fallos de todas las preguntas', async () => {
    const { accuracy } = await import('./quiz')
    expect(accuracy({ 1: { c: 2, w: 1 }, 2: { c: 1, w: 0 } })).toBeCloseTo(0.75)
    expect(accuracy({})).toBeNull()
  })
})

describe('textos', () => {
  it('nota con coma y una cifra decimal', async () => {
    const { fmt } = await import('./format')
    expect(fmt(7.25)).toMatch(/^7,[23]$/)
    expect(fmt(10)).toBe('10')
  })

  it('día y mes en español', async () => {
    const { day } = await import('./format')
    expect(day(new Date(2026, 4, 3).getTime())).toBe('3 de mayo')
  })

  it('mensaje de cualquier error', async () => {
    const { messageOf } = await import('./format')
    expect(messageOf(new Error('Sin red'))).toBe('Sin red')
    expect(messageOf({ message: 'JWT expired', code: 'PGRST301' })).toBe('JWT expired')
    expect(messageOf('raro')).toBe('Algo ha fallado.')
    expect(messageOf(null)).toBe('Algo ha fallado.')
  })
})
