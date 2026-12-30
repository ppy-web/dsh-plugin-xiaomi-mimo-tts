import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './support/host-fixtures.mjs'

const { SpeechToolAnnotation, receiptSelector } = await import('../src/client/conversation/speech-tool-annotation.ts')
const { coreZh, coreEn } = await import('../src/client/core-localization.ts')

function snapshot(...roots) {
  const rows = roots.map((root, i) => ({ key: String(i), kind: 'tool-call', data: { root } }))
  return { nodes: { values: () => rows, get: key => rows[Number(key)] } }
}

const result = (name, callId, status, subCalls = []) => ({
  name, callId, kind: 'tool-result', meta: { xiaomiSpeech: status }, subCalls,
})

test('annotations render only final receipts, including nested calls and historical replay', () => {
  const speak = result('speak', 'b', 'qqbot')
  const call = result('voice_call', 'a', 'missed')
  const currentCall = result('vs_tts_call', 'c', 'connected')
  const currentSpeak = result('vs_tts_speak', 'd', 'file')
  const chat = snapshot(call, currentSpeak, result('run_code', 'root', undefined, [result('run_code', 'parent', undefined, [speak, currentCall])]))
  const render = (toolName, callId, dict) => renderToStaticMarkup(createElement(SpeechToolAnnotation, {
    toolName, callId, useChat: select => select(chat), t: key => dict[key],
  }))
  assert.match(render('speak', 'b', coreZh), /QQ 已发送/)
  assert.match(render('voice_call', 'a', coreEn), /Missed/)
  assert.match(render('vs_tts_call', 'c', coreZh), /已接听/)
  assert.match(render('vs_tts_speak', 'd', coreZh), /已导出音频/)
  assert.equal(render('voice_call', 'c', coreZh), '')
  assert.equal(render('vs_tts_speak', 'b', coreZh), '')
  assert.equal(render('toString', 'a', coreEn), '')
  assert.equal(render('speak', 'a', coreZh), '')
  assert.equal(render('run_code', 'root', coreEn), '')
  assert.equal(render('voice_call', 'unknown', coreEn), '')
})

test('receipts update after dispatch and never reuse a stale label or expose untrusted data', () => {
  const select = receiptSelector('speak', 'x')
  const call = result('speak', 'x', 'file')
  assert.equal(select(snapshot({ name: 'speak', callId: 'x', phase: 'start', subCalls: [] })), undefined)
  assert.equal(select(snapshot(call)), 'receipt.file')
  assert.equal(select(snapshot({ ...call, isError: true })), undefined)
  assert.equal(select(snapshot({ ...call, meta: undefined })), undefined)
  assert.equal(select(snapshot(result('speak', 'x', 'connected'))), undefined)
  assert.equal(select(snapshot(result('speak', 'x', '/private/path'))), undefined)
  assert.equal(select(snapshot(result('speak', 'x', 'qqbot'))), 'receipt.qqbot')
  assert.equal(select(snapshot()), undefined)
})
