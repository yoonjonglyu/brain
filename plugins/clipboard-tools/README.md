# `@ryuislabs/brain-plugin-clipboard-tools`

OS-native clipboard read/write plugin for Brain with automatic API key and Bearer token redaction.

## Tools (`clipboard_tools`)
- `readClipboardAsync({ maxChars?, maskSecrets? })`: Read clipboard text safely with default secret masking.
- `writeClipboardAsync({ text })`: Write plain text to the OS clipboard.
