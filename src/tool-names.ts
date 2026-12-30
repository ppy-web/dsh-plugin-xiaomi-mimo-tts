/** Tool IDs shared by the host, preset prompts, permission checks and chat receipts. */
export const TTS_TOOLS = {
  call: 'vs_tts_call',
  speak: 'vs_tts_speak',
  synthesize: 'vs_tts_synthesize',
  speechMode: 'vs_tts_speech_mode',
  inspect: 'vs_tts_inspect',
  saveRole: 'vs_tts_save_role',
  saveScript: 'vs_tts_save_script',
  importScript: 'vs_tts_import_script',
  taskControl: 'vs_tts_task_control',
  qqbotVoice: 'vs_tts_qqbot_voice',
  qqbotMemory: 'vs_tts_qqbot_memory',
  qqbotSearchMeme: 'vs_tts_qqbot_search_meme',
  qqbotSendMeme: 'vs_tts_qqbot_send_meme',
} as const
