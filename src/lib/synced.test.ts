import { beforeEach, describe, expect, it, vi } from 'vitest'

import { db, resetDb } from '../test/fakeSupabase'

// Con sesión: asignaturas propias y ajustes van a Supabase (aquí, en memoria)
vi.mock('./supabase', () => import('../test/fakeSupabase'))

const subject = (name: string, n = 1) => ({
  name,
  questions: Array.from({ length: n }, (_, i) => ({ id: i + 1, question: '¿?', options: ['a', 'b'], correct: 'a' })),
})

beforeEach(() => {
  resetDb()
  vi.resetModules()
})

describe('asignaturas propias con Supabase', () => {
  beforeEach(() => {
    db.unique.custom_subjects = ['name']
  })

  it('añade, lista con su número de preguntas, lee y quita', async () => {
    const c = await import('./custom')
    await c.addCustom(subject('Redes', 3))
    expect(await c.listCustom()).toMatchObject([{ name: 'Redes', count: 3 }])
    expect(db.tables.custom_subjects[0].data).toEqual(subject('Redes', 3))
    expect((await c.getCustom('Redes')).questions).toHaveLength(3)
    await c.removeCustom('Redes')
    expect(db.tables.custom_subjects).toEqual([])
  })

  it('un nombre repetido da un mensaje claro', async () => {
    const c = await import('./custom')
    await c.addCustom(subject('Redes'))
    await expect(c.addCustom(subject('Redes', 5))).rejects.toThrow('Ya existe una asignatura llamada "Redes".')
    expect(db.tables.custom_subjects).toHaveLength(1)
  })

  it('otros errores de la base de datos se pasan tal cual', async () => {
    const c = await import('./custom')
    db.offline.add('custom_subjects')
    await expect(c.addCustom(subject('Redes'))).rejects.toThrow('Sin conexión')
    await expect(c.listCustom()).rejects.toThrow('Sin conexión')
    await expect(c.removeCustom('Redes')).rejects.toThrow('Sin conexión')
  })

  it('pedir una asignatura que no existe falla', async () => {
    const c = await import('./custom')
    await expect(c.getCustom('Nada')).rejects.toThrow()
  })
})

describe('ajustes con Supabase', () => {
  it('se guardan como clave y valor y se cargan al entrar', async () => {
    const s = await import('./settings')
    await s.setExamIso('2027-06-01')
    await s.setHiddenSubjects(['Bases de datos'])
    await s.setExamIso('2027-06-15')
    expect(db.tables.user_settings).toEqual([
      { key: 'exam_date', value: '2027-06-15' },
      { key: 'hidden_subjects', value: ['Bases de datos'] },
    ])
    vi.resetModules()
    const again = await import('./settings')
    db.tables.user_settings.push({ key: 'desconocido', value: 1 })
    await again.loadSettings()
    expect(again.examIso()).toBe('2027-06-15')
    expect(again.hiddenSubjects()).toEqual(['Bases de datos'])
    expect(again.examDate()).toEqual(new Date(2027, 5, 15))
  })

  it('si no se puede guardar, el valor en memoria no cambia', async () => {
    const s = await import('./settings')
    const before = s.examIso()
    db.offline.add('user_settings')
    await expect(s.setExamIso('2030-01-01')).rejects.toThrow('Sin conexión')
    expect(s.examIso()).toBe(before)
    await expect(s.loadSettings()).rejects.toThrow('Sin conexión')
  })

  it('sin fecha guardada, el examen es dentro de 60 días', async () => {
    const s = await import('./settings')
    const days = Math.round((s.examDate().getTime() - new Date(new Date().toDateString()).getTime()) / 864e5)
    expect(days).toBeGreaterThanOrEqual(59)
    expect(days).toBeLessThanOrEqual(61) // cambio de hora
    expect(s.examIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
