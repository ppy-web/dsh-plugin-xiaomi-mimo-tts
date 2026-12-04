import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { createOrbProgram } = await loadClientModule('src/client/conversation/voiceorbs/lib/orb-webgl.ts')

test('generated WebGL setup failures delete each created shader and program exactly once', () => {
  const failures = fc.constantFrom('none', 'context', 'vertex-create', 'vertex-compile', 'fragment-create', 'fragment-compile', 'program-create', 'program-link')
  fc.assert(fc.property(failures, fc.string({ maxLength: 80 }), fc.string({ maxLength: 80 }), (failure, vertex, fragment) => {
    const created = [], deleted = [], attached = [], sources = [], used = []
    const gl = {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      createShader(type) {
        if (failure === (type === 1 ? 'vertex-create' : 'fragment-create')) return null
        const shader = { type }; created.push(shader); return shader
      },
      shaderSource(shader, source) { sources.push([shader.type, source]) },
      compileShader() {},
      getShaderParameter(shader, key) {
        assert.equal(key, this.COMPILE_STATUS)
        return failure !== (shader.type === 1 ? 'vertex-compile' : 'fragment-compile')
      },
      deleteShader(shader) { deleted.push(shader) },
      createProgram() {
        if (failure === 'program-create') return null
        const program = { kind: 'program' }; created.push(program); return program
      },
      attachShader(program, shader) { attached.push([program, shader]) },
      linkProgram() {},
      getProgramParameter(_program, key) { assert.equal(key, this.LINK_STATUS); return failure !== 'program-link' },
      useProgram(program) { used.push(program) },
      deleteProgram(program) { deleted.push(program) },
    }
    const canvas = { getContext(type, options) {
      assert.equal(type, 'webgl')
      assert.deepEqual(options, { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' })
      return failure === 'context' ? null : gl
    } }
    const result = createOrbProgram(canvas, vertex, fragment)
    if (failure === 'none') {
      assert.equal(result.gl, gl)
      assert.equal(used.length, 1)
      assert.equal(used[0], result.program)
      assert.deepEqual(attached.map(([, shader]) => shader.type), [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER])
      assert.deepEqual(sources, [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]])
      assert.deepEqual(deleted, [])
      result.dropResources()
    } else {
      assert.equal(result, null)
      assert.deepEqual(used, [])
    }
    assert.equal(deleted.length, created.length)
    assert.equal(new Set(deleted).size, created.length)
    assert.deepEqual(new Set(deleted), new Set(created))
  }), { seed: 0xfb0399d, numRuns: 200 })
})
