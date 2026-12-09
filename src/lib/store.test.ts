import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { db, resetDb } from '../test/fakeSupabase'

vi.mock('./supabase', () => import('../test/fakeSupabase'))

import * as store from './store'

function fakeStorage() {
  // Las claves son propiedades propias, como en el navegador (prepareSignOut recorre Object.keys)
  const s: Record<string, string> = {}
  Object.defineProperties(s, {
    getItem: { value: (k: string) => (Object.hasOwn(s, k) ? s[k] : null) },
    setItem: { value: (k: string, v: string) => void (s[k] = String(v)) },
    removeItem: { value: (k: string) => void delete s[k] },
  })
  return s
}
const local = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))
const T = '2026-03-01T10:00:00.000Z'

beforeEach(() => {
  resetDb()
  vi.stubGlobal('localStorage', fakeStorage())
  vi.stubGlobal('window', new EventTarget())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllGlobals())

describe('respuestas', () => {
  it('se guardan en la caché y se suben solas', async () => {
    store.saveAnswer('Redes', 1, true, { 1: { c: 1, w: 0 } })
    expect(local('quiz_Redes')).toEqual({ 1: { c: 1, w: 0 } })
    await vi.waitFor(() => expect(db.tables.answers).toHaveLength(1))
    expect(db.tables.answers[0]).toMatchObject({ subject: 'Redes', question_id: 1, ok: true })
    expect(local('quiz_outbox')).toEqual([])
  })

  it('sin conexión se quedan en la cola, y reintentar no las duplica', async () => {
    db.offline.add('answers')
    store.saveAnswer('Redes', 1, false, {})
    store.saveAnswer('Redes', 2, true, {})
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    expect(local('quiz_outbox')).toHaveLength(2)
    db.offline.clear()
    const queued = local('quiz_outbox')
    await store.flushAnswers()
    put('quiz_outbox', queued) // como si la confirmación se hubiera perdido
    await store.flushAnswers()
    expect(db.tables.answers).toHaveLength(2)
    expect(local('quiz_outbox')).toEqual([])
  })

  it('el progreso suma la base antigua, lo del servidor y lo que falta por subir', async () => {
    db.tables.progress = [{ subject: 'Redes', data: { 1: { c: 1, w: 0 } } }]
    db.tables.question_stats = [
      { subject: 'Redes', question_id: 1, c: 2, w: 1, l: true, s: 2, t: T, f: T },
      { subject: 'Redes', question_id: 2, c: 0, w: 1, l: false, s: 0, t: T, f: T },
      { subject: 'Otra', question_id: 1, c: 9, w: 9, l: true, s: 9, t: T, f: T },
    ]
    db.offline.add('answers')
    put('quiz_outbox', [{ id: 'a', subject: 'Redes', question_id: 2, ok: true, created_at: '2026-03-02T10:00:00.000Z' }])
    const p = await store.loadProgress('Redes')
    expect(p[1]).toEqual({ c: 3, w: 1, l: true, s: 2, t: Date.parse(T), f: 0 }) // vista antes que las respuestas: antigua
    expect(p[2]).toMatchObject({ c: 1, w: 1, l: true, f: Date.parse(T) })
    expect(local('quiz_Redes')).toEqual(p)
  })

  it('sin conexión el progreso sale de la caché', async () => {
    put('quiz_Redes', { 5: { c: 1, w: 0 } })
    db.offline.add('*')
    expect(await store.loadProgress('Redes')).toEqual({ 5: { c: 1, w: 0 } })
    expect(console.warn).toHaveBeenCalledWith('Sincronización pendiente:', expect.any(Error))
  })

  it('el progreso de la versión anterior se sube una vez sin contar dos veces lo de la cola', async () => {
    put('quiz_dirty', ['Redes', 'Otra'])
    put('quiz_Redes', { 1: { c: 2, w: 1 }, 2: { c: 0, w: 3 } })
    put('quiz_outbox', [
      { id: 'a', subject: 'Redes', question_id: 1, ok: true, created_at: T },
      { id: 'b', subject: 'Redes', question_id: 2, ok: false, created_at: T },
    ])
    await store.loadProgress('Redes')
    expect(db.tables.progress[0]).toMatchObject({ subject: 'Redes', data: { 1: { c: 1, w: 1 }, 2: { c: 0, w: 2 } } })
    expect(local('quiz_dirty')).toEqual(['Otra'])
    expect(db.tables.answers).toHaveLength(2)
    await store.loadProgress('Redes')
    expect(db.calls.filter(c => c === 'upsert progress')).toHaveLength(1)
  })

  it('borrar el progreso de una asignatura no toca las demás', async () => {
    db.tables.answers = [{ subject: 'Redes', id: '1' }, { subject: 'Otra', id: '2' }]
    db.tables.progress = [{ subject: 'Redes' }, { subject: 'Otra' }]
    put('quiz_Redes', { 1: { c: 1, w: 0 } })
    put('quiz_outbox', [{ id: 'x', subject: 'Redes' }, { id: 'y', subject: 'Otra' }])
    put('quiz_dirty', ['Redes'])
    await store.resetProgress('Redes')
    expect(db.tables.answers).toEqual([{ subject: 'Otra', id: '2' }])
    expect(db.tables.progress).toEqual([{ subject: 'Otra' }])
    expect(local('quiz_outbox')).toEqual([{ id: 'y', subject: 'Otra' }])
    expect([local('quiz_dirty'), local('quiz_Redes')]).toEqual([[], {}])
  })

  it('borrar sin conexión falla y no pierde nada', async () => {
    put('quiz_Redes', { 1: { c: 1, w: 0 } })
    db.offline.add('answers')
    await expect(store.resetProgress('Redes')).rejects.toThrow('Sin conexión')
    expect(local('quiz_Redes')).toEqual({ 1: { c: 1, w: 0 } })
  })
})

describe('intentos', () => {
  const attempt = { subject: 'Redes', mode: 'random' as const, total: 10, correct: 7, wrong: 2, skipped: 1, grade: 6.5 }

  it('se guardan, se suben y no se repiten', async () => {
    store.addAttempt(attempt)
    await vi.waitFor(() => expect(db.tables.attempts).toHaveLength(1))
    expect(local('quiz_unsynced')).toEqual([])
    await store.flushAttempts()
    expect(db.tables.attempts).toHaveLength(1)
  })

  it('el historial se pide por páginas y la nota vuelve a ser un número', async () => {
    db.tables.attempts = Array.from({ length: 1001 }, (_, i) => ({ ...attempt, id: String(i), grade: '7.50', created_at: T }))
    const list = await store.loadAttempts()
    expect(list).toHaveLength(1001)
    expect(list[1000].grade).toBe(7.5)
    expect(db.calls.filter(c => c === 'select attempts')).toHaveLength(2)
  })

  it('sin conexión el historial sale de la caché y lo nuevo espera', async () => {
    db.offline.add('attempts')
    store.addAttempt(attempt)
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    const list = await store.loadAttempts()
    expect(list).toHaveLength(1)
    expect(local('quiz_unsynced')).toEqual([list[0].id])
  })
})

describe('dudosas', () => {
  it('marcar y desmarcar avisa a las pantallas y se sube', async () => {
    const seen: string[][] = []
    const off = store.onFlagsChange(f => seen.push([...f]))
    store.setFlag('Redes', 3, true)
    await vi.waitFor(() => expect(db.tables.flags).toEqual([{ subject: 'Redes', question_id: 3 }]))
    store.setFlag('Redes', 3, false)
    await vi.waitFor(() => expect(db.tables.flags).toEqual([]))
    off()
    store.setFlag('Redes', 4, true)
    expect(seen).toEqual([['Redes:3'], []])
    await vi.waitFor(() => expect(local('quiz_flags_pending')).toEqual({}))
  })

  it('lo que no se ha subido manda sobre lo que dice el servidor', async () => {
    db.tables.flags = [{ subject: 'Redes', question_id: 1 }, { subject: 'Redes', question_id: 2 }]
    db.offline.add('flags')
    store.setFlag('Redes', 1, false)
    store.setFlag('Redes', 9, true)
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())
    db.offline.clear()
    put('quiz_flags_pending', { 'Redes:1': false, 'Redes:9': true })
    expect([...(await store.loadFlags())].sort()).toEqual(['Redes:2', 'Redes:9'])
    expect(local('quiz_flags_pending')).toEqual({})
  })

  it('sin conexión las dudosas salen de la caché', async () => {
    put('quiz_flags', ['Redes:1'])
    db.offline.add('*')
    expect([...(await store.loadFlags())]).toEqual(['Redes:1'])
  })

  it('claves con dos puntos en el nombre y asignaturas de nombre parecido', () => {
    expect(store.parseFlag('Tema 1: Redes:12')).toEqual({ subject: 'Tema 1: Redes', id: 12 })
    const flags = new Set(['Red:1', 'Redes:2', 'Redes:5'])
    expect([...store.flaggedIds(flags, 'Redes')]).toEqual([2, 5])
    expect([...store.flaggedIds(flags, 'Red')]).toEqual([1])
  })
})

describe('racha de estudio', () => {
  const on = (iso: string) => ({ created_at: iso }) as store.Attempt
  const now = new Date(2026, 2, 10, 18)

  it('cuenta días seguidos hasta hoy', () => {
    const days = [new Date(2026, 2, 10, 9), new Date(2026, 2, 9, 22), new Date(2026, 2, 8, 8), new Date(2026, 2, 6, 8)]
    expect(store.studyStreak(days.map(d => on(d.toISOString())), now)).toBe(3)
  })

  it('si hoy aún no se ha estudiado, cuenta hasta ayer; con un hueco, se corta', () => {
    expect(store.studyStreak([on(new Date(2026, 2, 9, 10).toISOString()), on(new Date(2026, 2, 8, 10).toISOString())], now)).toBe(2)
    expect(store.studyStreak([on(new Date(2026, 2, 7, 10).toISOString())], now)).toBe(0)
    expect(store.studyStreak([], now)).toBe(0)
  })
})

describe('cerrar sesión', () => {
  it('sube lo pendiente y borra solo los datos de la app', async () => {
    put('quiz_outbox', [{ id: 'a', subject: 'Redes', question_id: 1, ok: true, created_at: T }])
    put('quiz_Redes', { 1: { c: 1, w: 0 } })
    put('otra_app', 1)
    expect(await store.prepareSignOut()).toBe(true)
    expect(db.tables.answers).toHaveLength(1)
    expect(Object.keys(localStorage)).toEqual(['otra_app'])
  })

  it('si no se puede subir, no borra nada salvo que se fuerce', async () => {
    put('quiz_outbox', [{ id: 'a', subject: 'Redes', question_id: 1, ok: true, created_at: T }])
    db.offline.add('answers')
    expect(await store.prepareSignOut()).toBe(false)
    expect(local('quiz_outbox')).toHaveLength(1)
    expect(await store.prepareSignOut(true)).toBe(true)
    expect(Object.keys(localStorage)).toEqual([])
  })
})
