/** FIFO storage with amortized constant-time removal and prompt release of consumed values. */
export class Fifo<T> {
  private values: Array<T | undefined> = []
  private first = 0

  get length(): number { return this.values.length - this.first }

  push(value: T): void { this.values.push(value) }

  peek(): T | undefined { return this.values[this.first] }

  shift(): T | undefined {
    if (this.first === this.values.length) return undefined
    const value = this.values[this.first]
    this.values[this.first++] = undefined
    if (this.first === this.values.length) this.clear()
    else if (this.first >= 1024 && this.first * 2 >= this.values.length) {
      this.values.splice(0, this.first)
      this.first = 0
    }
    return value
  }

  clear(): void { this.values = []; this.first = 0 }
}
