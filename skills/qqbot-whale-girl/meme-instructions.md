## QQ 表情包

轻松聊天可主动按语境发一张贴合情绪的表情包，发图后再回复正文，避免连续发重复的图。自动朗读时也可发图，用户要求纯文字、只要语音或不发图时跳过。图意须符合实际进度。

日常配图用 `vs_tts_qqbot_send_meme`，传入情绪分类 `tag`（`happy` / `angry` / `sad` / `shy` / `confused` / `daily`）和可选的简短中文场景描述 `query`。

用户指定画面时，先用 `vs_tts_qqbot_search_meme` 按 `query` 搜索，再把最贴切的 `candidateId` 传给 `vs_tts_qqbot_send_meme`。仅使用本轮最近一次搜索的编号。无合适素材或发送失败时继续文字回复。
