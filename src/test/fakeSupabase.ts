// Supabase en memoria para las pruebas: tablas como arrays y una consulta encadenable que imita
// al cliente real. `offline` hace fallar las tablas indicadas ('*' = todas), como sin conexión.
// Uso: vi.mock('./supabase', () => import('../test/fakeSupabase'))
type Row = Record<string, unknown>

type Db = {
  tables: Record<string, Row[]>
  offline: Set<string>
  calls: string[]
  /** columnas únicas por tabla, para que insert falle con 23505 como Postgres */
  unique: Record<string, string[]>
}

// Uno solo aunque vi.resetModules vuelva a cargar este archivo
const shared = globalThis as { __fakeDb?: Db }
export const db: Db = (shared.__fakeDb ??= { tables: {}, offline: new Set(), calls: [], unique: {} })

export function resetDb() {
  db.tables = {}
  db.offline = new Set()
  db.calls = []
  db.unique = {}
}

class Query {
  private op = 'select'
  private rows: Row[] = []
  private conflict: string[] = []
  private ignore = false
  private filters: [string, unknown][] = []
  private span: [number, number] | null = null
  private one = false
  private required = false
  private table: string
  constructor(table: string) {
    this.table = table
  }
  select() { return this }
  order() { return this }
  delete() { this.op = 'delete'; return this }
  upsert(rows: Row | Row[], opts: { onConflict: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert'
    this.rows = Array.isArray(rows) ? rows : [rows]
    this.conflict = opts.onConflict.split(',').filter(k => k !== 'user_id') // user_id lo pone el servidor
    this.ignore = !!opts.ignoreDuplicates
    return this
  }
  eq(col: string, value: unknown) { this.filters.push([col, value]); return this }
  range(from: number, to: number) { this.span = [from, to]; return this }
  maybeSingle() { this.one = true; return this }
  single() { this.one = true; this.required = true; return this }
  insert(row: Row) { this.op = 'insert'; this.rows = [row]; return this }
  then<T>(ok: (r: { data: unknown; error: Error | null }) => T, ko?: (e: unknown) => T) {
    return Promise.resolve(this.run()).then(ok, ko)
  }
  private run() {
    db.calls.push(`${this.op} ${this.table}`)
    if (db.offline.has(this.table) || db.offline.has('*')) return { data: null, error: new Error('Sin conexión') }
    const table = (db.tables[this.table] ??= [])
    const match = (r: Row) => this.filters.every(([c, v]) => r[c] === v)
    if (this.op === 'insert') {
      const keys = db.unique[this.table] ?? []
      if (this.rows.some(row => table.some(r => keys.length && keys.every(k => r[k] === row[k]))))
        return { data: null, error: Object.assign(new Error('duplicate key'), { code: '23505' }) }
      table.push(...this.rows.map(r => ({ ...r })))
      return { data: null, error: null }
    }
    if (this.op === 'upsert') {
      for (const row of this.rows) {
        const i = table.findIndex(r => this.conflict.every(k => r[k] === row[k]))
        if (i < 0) table.push({ ...row })
        else if (!this.ignore) table[i] = { ...row }
      }
      return { data: null, error: null }
    }
    if (this.op === 'delete') {
      db.tables[this.table] = table.filter(r => !match(r))
      return { data: null, error: null }
    }
    let data = table.filter(match)
    if (this.span) data = data.slice(this.span[0], this.span[1] + 1)
    if (this.required && !data.length) return { data: null, error: new Error('No rows') }
    return { data: this.one ? (data[0] ?? null) : data, error: null }
  }
}

export const sb = { from: (table: string) => new Query(table) }
