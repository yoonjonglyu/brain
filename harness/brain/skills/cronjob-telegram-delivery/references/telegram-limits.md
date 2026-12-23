# Telegram Bot API Limitations Summary

## Message Length Limits
- **Maximum 4096 characters** (based on UTF-16 code units)
- Entity offsets are also counted during Markdown parsing, so **a practical safety margin of 4000 characters** is recommended
- Exceeding this returns a `Message is too long` error (HTTP 400)

## Rate Limits
- **Same chat: 1 message per second** (per bot)
- Sending consecutively to the same chat triggers `Too Many Requests` (HTTP 429) requiring a wait of `retry_after` seconds
- Groups and channels are more lenient, but the same principle applies

## Markdown / HTML Parsing
- Specifying `parse_mode: "MarkdownV2"` or `"HTML"` enforces strict entity validation
- Broken Markdown (unclosed tags, invalid escapes) causes delivery failure
- **Recommended: omit `parse_mode` (plain text) or use validated Markdown only**

## Threads / Topics (Forum / Supergroup)
- Targeted topic delivery is possible when `message_thread_id` is required
- If a topic is deleted or moved, returns `Message thread not found` (HTTP 400)
- **To avoid topic dependency**: omit `message_thread_id` to send in the standard chat flow
- Or send a private DM using only `chat_id` (`origin` or explicit `user_id`)

## Encoding Issues
- The Telegram API is **UTF-8** based
- Running the bot process in a Windows `cp949` console can corrupt emojis or special characters
- Fix: set the `PYTHONIOENCODING=utf-8` environment variable or pass stdout directly via `no_agent: true`

## File / Media Delivery
- Separate endpoints such as `sendDocument` and `sendPhoto`
- File size limits depend on bot permissions (standard 20MB, premium 2GB)

## Practical Tips
1. **Length limit**: Check `len(text) > 4000` before sending -> truncate and add a "check the file" note
2. **Retry logic**: On HTTP 429, wait `retry_after` seconds and retry (up to 3 times)
3. **Topic-independent delivery**: Use `deliver: "telegram:CHAT_ID"` and omit `message_thread_id`
4. **Logging**: Record delivery success/failure, retry counts, and error codes
5. **Testing**: Run `python script.py` locally -> verify stdout before registering the cron job