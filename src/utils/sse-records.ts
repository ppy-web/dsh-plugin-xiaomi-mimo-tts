function sseRecordData(record: string): string {
  return record.split(/\r?\n/u)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n')
}

/** Parse complete SSE records while retaining the final partial record for the next network chunk. */
export function parseSseRecords(value: string): { events: string[]; remainder: string } {
  const records = value.split(/\r?\n\r?\n/u)
  const remainder = records.pop() ?? ''
  const events = records.map(sseRecordData).filter((record) => record.length > 0)
  return { events, remainder }
}

/** Collect unfinished SSE records without repeatedly rescanning their earlier fragments. */
export class SseRecordBuffer {
  private blocks: string[] = []
  private fragments: string[] = []
  private fragmentLength = 0
  private tail = ''

  get pendingLength(): number { return this.fragmentLength + this.tail.length }

  append(chunk: string): string[] {
    const source = this.tail + chunk
    const events: string[] = []
    let start = 0
    for (const match of source.matchAll(/\r?\n\r?\n/gu)) {
      this.addFragment(source.slice(start, match.index))
      const event = sseRecordData(this.takeFragments())
      if (event.length > 0) events.push(event)
      start = match.index + match[0].length
    }
    const remainder = source.slice(start)
    // The longest separator has four UTF-16 units; retain three across chunks.
    const split = Math.max(0, remainder.length - 3)
    this.addFragment(remainder.slice(0, split))
    this.tail = remainder.slice(split)
    return events
  }

  finish(): string[] {
    const remaining = this.takeFragments() + this.tail
    this.tail = ''
    return remaining.trim() ? parseSseRecords(`${remaining}\n\n`).events : []
  }

  private addFragment(fragment: string): void {
    if (!fragment) return
    this.fragments.push(fragment)
    this.fragmentLength += fragment.length
    // Bound per-chunk bookkeeping when a peer splits one record into tiny chunks.
    if (this.fragments.length >= 512) {
      this.blocks.push(this.fragments.join(''))
      this.fragments = []
    }
  }

  private takeFragments(): string {
    const value = this.blocks.join('') + this.fragments.join('')
    this.blocks = []
    this.fragments = []
    this.fragmentLength = 0
    return value
  }
}
