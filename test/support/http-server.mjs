import { randomInt } from 'node:crypto'
import { once } from 'node:events'

// Some Windows dynamic port ranges include ports that fetch refuses (e.g. 5060).
// Bind directly in the high private range so parallel tests cannot race a port probe.
export async function listenForFetch(server) {
  for (let attempt = 1; ; attempt++) {
    try {
      server.listen(randomInt(49152, 65536), '127.0.0.1')
      await once(server, 'listening')
      return `http://127.0.0.1:${server.address().port}`
    } catch (error) {
      if (attempt >= 10 || (error.code !== 'EADDRINUSE' && error.code !== 'EACCES')) throw error
    }
  }
}
