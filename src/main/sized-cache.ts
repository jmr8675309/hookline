/** Keeps values up to a total size. What was used longest ago goes first. */
export class SizedCache<T> {
  private readonly held = new Map<string, { value: T; bytes: number }>()
  private bytes = 0

  constructor(private readonly maxBytes: number, private readonly sizeOf: (value: T) => number) {}

  get(name: string): T | undefined {
    const entry = this.held.get(name)
    if (!entry) return undefined
    this.held.delete(name) // Moves it to the end.
    this.held.set(name, entry)
    return entry.value
  }

  /** The value itself always stays, however large it is. */
  set(name: string, value: T): void {
    this.drop(name)
    const bytes = this.sizeOf(value)
    this.held.set(name, { value, bytes })
    this.bytes += bytes
    for (const old of this.held.keys()) {
      if (this.bytes <= this.maxBytes || old === name) break
      this.drop(old)
    }
  }

  /** Hands the value over: it is no longer held here. */
  take(name: string): T | undefined {
    const value = this.held.get(name)?.value
    this.drop(name)
    return value
  }

  /** The total size of what is held now. */
  get size(): number {
    return this.bytes
  }

  /** Drops what was used longest ago until no more than `maxBytes` are left. Nothing is spared, unless `only` says which may go. */
  trim(maxBytes: number, only?: (value: T) => boolean): void {
    for (const [old, { value }] of this.held) {
      if (this.bytes <= maxBytes) break
      if (!only || only(value)) this.drop(old)
    }
  }

  clear(): void {
    this.held.clear()
    this.bytes = 0
  }

  private drop(name: string): void {
    this.bytes -= this.held.get(name)?.bytes ?? 0
    this.held.delete(name)
  }
}
