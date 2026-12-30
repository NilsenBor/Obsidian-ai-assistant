# AI Assistant for Obsidian

Edit selected text, search your vault, and review proposed changes across multiple notes.

## Edit text

Select a draft and run **Prompt about selection…**. Try asking, “Cut this draft in half while keeping the links and Markdown headings.” You can copy the result, insert it below the original, or replace the selection. With no text selected, you can insert the response at the cursor.

To attach an image, enable **Image input** and choose a model that accepts images.

## Chat with your vault

Run **Open assistant** to open the chat panel. Models that support tool calls can search the vault, list files, and read notes in sections.

| Task | Example prompt |
| --- | --- |
| Compare sources | Find the deadlines in my release notes. Flag conflicting dates and link to each source. |
| Write a new note | Read the notes in the Meetings folder and create Weekly Review.md with decisions and open questions. |
| Update several files | Suggest edits to project notes that still use the old product name. |
| Organize folders | Create an Archive folder and move last year's meeting notes into it. |

When you paste text that the plugin recognizes as an excerpt from a note, it attaches the file path and line numbers.

## Review and undo changes

The assistant can propose creating, editing, and deleting files. It can also create and delete folders, and move, rename, or duplicate files and folders.

- Expand a proposal to check the path and see which lines would be added or removed.
- **Accept** applies one operation. **Reject** dismisses it. **Accept all** and **Reject all** below a response apply only to that response. The accept button in the header covers all chats.
- **Undo** reverses one accepted operation. Restore a checkpoint to reverse changes from the selected message onward.
- If a note has changed since the proposal was created, the plugin may refuse to apply the edit. Ask the assistant to reread the note and propose an updated edit.

When applying a batch, the plugin stops at the first error and tries to undo completed operations in reverse order. Manual edits can prevent a rollback. Check the notification and the status of each operation. Automatically created parent folders may remain empty.

If a folder copy fails, the plugin compares the files it created with the snapshot. It moves the partial copy to the trash if the contents match. If anything has changed, it leaves the folder in place for manual review.

## Chat history and summaries

Each chat has its own history and a Markdown summary in the `AI Assistant Chats` folder. Open the summary from the chat header. The plugin makes additional model requests to update the summary after user and assistant messages. These updates can overwrite manual edits to the summary file.

The default history limit is 4 MB. When history exceeds the limit, the plugin first omits images from saved history, then removes older chats if necessary. The default snapshot limit for file operations is 512 KB. The plugin rejects operations that exceed this limit.

## Chat context

Before each chat request, the plugin estimates the size of instructions, history, attachments, tool definitions, calls, and results. It reserves space for the reply. The default context window is 24,000 tokens. Actual usage depends on the model.

When space runs low, the plugin shortens the history and marks truncated tool results. For long notes, ask it to read a specific range of lines. It keeps your latest message and tool arguments intact. If they cannot fit, processing stops. Shorten the request or increase **Context window (tokens)**. Changes already proposed remain available for review.

## Models and data

OpenAI-compatible services, Anthropic, and Google Gemini each have their own API key, base URL, and model list. Obsidian's secret storage holds the keys. Shared settings control model instructions, context size, timeouts, and retries.

**What your provider receives.** Requests can include messages, attachments, the active note's path, search excerpts, and the contents of files the model reads through tools. Reading files does not require separate approval. Rejecting a proposed edit cannot retract data already sent.
