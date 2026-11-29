# ThreadStack launch post drafts

Ten drafts, each written for a channel and an angle. Replace every `[TK: ...]` before posting. Facts trace to `extension/README.md`, the root `README.md` and `extension/evidence/acceptance/`.

---

## 1. Flagship launch (LinkedIn)

I'm launching ThreadStack today. It's a Chrome and Edge extension that keeps every AI session you run in one window: Claude Code, Codex, Claude, ChatGPT, Gemini, Grok, Perplexity, and more than two dozen other agents and chat sites you can turn on.

The problem it solves is finding your own work again. If you use four or five AI tools, the decision you made last week sits in one of five sidebars under a title the model picked, and keyword search inside each app rarely finds it. ThreadStack captures each conversation as you open it, writes a one-line gist and a summary of where you left off, the decisions made, the next steps and the open questions, and files the thread into a project. Every decision and next step links to the message it came from, so you can check it instead of trusting it.

A few choices I made on purpose:

- Everything is stored in your browser. Nothing leaves it unless you add your own Anthropic API key or AWS credentials for Claude analysis.
- Capture only reads. It adds nothing to the page you're on and skips any reply that's still being written.
- Claude Code and Codex sessions on your own machine import too, each with its git branch and a ready-to-copy resume command.

The full-page workbench puts live provider tabs, a split view, and a status board of the sessions waiting on you behind one rail.

I'd really like feedback from people running several agents at once, especially on which providers you want captured next.

[TK: install link]

---

## 2. Short launch (X)

Launched ThreadStack today. It captures your Claude, ChatGPT, Claude Code, Codex and Gemini sessions as you open them, summarizes where you left off, and files each one into a project. Everything stays in your browser. Excited to finally put it out.

[TK: install link]

---

## 3. Coding agents and the status board (LinkedIn or X long post)

ThreadStack's status board is built for one situation: you have several coding agents running and one of them is waiting on you.

The board sorts every open session into three columns from what each page last showed: Needs you (waiting for an approval or an answer, or failed), Running, and Idle. Sessions that need you have an Open or Answer button. There's no Approve button, and that's deliberate: the extension can't approve a provider's permission prompt, so it opens the session and you approve it there.

Local sessions come in as well. Point it at `~/.claude/projects` or `~/.codex/sessions` once, and new sessions sync every time the library opens, each with its working directory, git branch, model, and the `claude --resume` or `codex resume` command to pick it back up.

If you run agents in parallel, I'd like to hear what else the board should show.

[TK: install link]

---

## 4. Local-first, with the caveat stated (LinkedIn)

The first question I'd ask about a tool that reads my AI conversations is where they go. For ThreadStack the answer is your browser's extension storage, which websites and content scripts can't read.

Nothing is sent anywhere until you add a key. On-device analysis runs on every capture with no network and no key, and it writes a gist, topics, decisions and next steps. Claude analysis is optional and runs through your own Anthropic API key, Amazon Bedrock, or Claude Platform on AWS. Threads you mark local-only, and threads filed in a local-only project, are never sent to Claude or to an embedding API, and Settings lists every host that captured text can reach with your current settings.

One limit worth knowing before you turn Claude analysis on: the local-only check happens when a thread is analyzed, so a brand-new conversation that hasn't been filed yet is sent before Claude can recognize it as personal. If that matters for a conversation, mark it local-only first or switch automatic analysis off.

[TK: install link]

---

## 5. Grounded summaries and Ask (LinkedIn)

I set one rule for ThreadStack's Claude analysis that I wasn't willing to relax: every key point, decision, next step and open question has to quote its source message word for word, and anything Claude can't ground gets dropped.

The rule costs some coverage, since anything ungrounded is dropped, and in exchange every item is checkable. Each thread gets a gist, an overview, the decisions with their reasons, what was produced, where you left off, and the single next step. Click any item and you land on the message it came from.

The same grounding carries into Ask. You can ask your library "What did I decide about the Stripe webhook retries?" and Claude answers from your own threads with numbered citations you can open.

Claude Opus 5.5 is the default model, with Sonnet 5.5, Haiku 5.5 and Fable 5.1 selectable. Summaries written by older versions are never re-analyzed behind your back; Settings shows the count and a cost estimate before you choose to improve them.

[TK: install link]

---

## 6. Cost control from a finance lens (LinkedIn)

Coming from finance, the thing I distrust most in AI tools is a bill I couldn't see coming. ThreadStack runs on your own Anthropic or AWS credentials, so I built the cost controls into the product itself.

- A daily limit caps Claude analysis, 150 threads by default, and Settings shows a cost estimate for your library and model.
- Claude reads a thread once the chat has gone quiet, so an active conversation isn't re-analyzed after every message.
- Filling a Table column with Claude reads each thread's title, gist, summary and topics, never the whole transcript, 20 threads per request. Before it starts, a dialog says how many threads it will read and what it should cost, and Stop keeps whatever was already written.
- Re-analyzing older summaries is opt-in and shows the count and estimate first.

None of this is novel on its own, but together it means you see the spend before you make it.

[TK: install link]

---

## 7. Show HN

**Title:** Show HN: ThreadStack, a local-first organizer for every AI chat and coding session

**Body:**

ThreadStack is a Chrome and Edge (MV3) extension that captures conversations from ChatGPT, Claude, Claude Code, Codex, Gemini, Grok, Perplexity, DeepSeek and others, summarizes them, and files them into projects. Everything is stored in extension IndexedDB.

Some implementation details people here may care about:

- On ChatGPT and Claude it reads the conversation JSON the page already loads, through a page-world observer that never alters the response and sends no request of its own. DOM reading stays as the live fallback and merges by the site's message ids, so long conversations the site renders in pieces aren't stored twice.
- Capture is zero-footprint. The acceptance gate checks for zero injected nodes and byte-identical host screenshots with the extension closed.
- Search fuses keyword, phrase, fuzzy and vector matches with reciprocal rank fusion. On-device 384-dimension feature-hashed vectors are always maintained; hosted embeddings (Voyage, Cohere, Bedrock, OpenAI, or Ollama locally) and a reranker are optional.
- Auto-filing uses a fixed precedence: your choice, then the provider's own project or repository, then Claude's judgement, then project keywords, then nearest neighbours among confidently filed threads.
- In the packaged-extension benchmark, a 10,000-thread library warm-opens in under a quarter second at p95 and local search returns in single-digit milliseconds.

Claude analysis is optional and uses your own key. Every key point, decision, next step and open question in a summary must quote its source message or it's dropped.

Known gaps: opt-in adapters beyond the default providers are tested against synthetic fixtures, not signed-in pages, and history import for those newer products isn't built yet. I'd appreciate bug reports on sites where capture looks wrong; Settings has a "Check capture" diagnostic that copies counts only, no content.

[TK: repo or install link]

---

## 8. The Table view (X long post or LinkedIn)

ThreadStack's Table view turns a pile of AI conversations into something you can sort and query.

Every thread is a row with columns like provider, status, project, topics and last active. You can add your own columns (text, number, checkbox, one choice or several) and give each one a sentence describing what belongs in it. Claude reads that sentence when it fills the column, so "whether the thread ended with code that shipped" becomes a column you can sort by.

Your values always win. Anything you type is never replaced, and it gets sent to Claude as an example to follow. Values Claude wrote carry an AI mark with its reason as the tooltip, and you can refill or clear only Claude's values while yours stay put.

Curious to see what columns people come up with.

[TK: install link]

---

## 9. Paperclip agent work as threads (LinkedIn)

ThreadStack also syncs Paperclip, the open-source control plane for running companies of AI agents. If you run a Paperclip server, connect it in Settings and every issue becomes a thread: the task, its comment thread, and the transcripts of the agent runs that worked on it, in time order.

Each run opens with a one-line header showing the agent, the outcome, the duration, tokens and cost, then the transcript with tool calls condensed. The thread records who did the work (for example `Engineer · Claude Code`) and takes its status from the issue, and a Claude Code or Codex run links to the local session behind it.

It only reads. Apart from the sign-in request and revoking its own key when you sign out, ThreadStack sends Paperclip nothing but GET requests. Sync runs every five minutes, reads only issues changed since the last sync, and backs off on rate limits.

The workbench also embeds Paperclip's own app as a view, so your agent company and your personal sessions sit behind one rail.

[TK: install link]

---

## 10. What isn't finished yet (LinkedIn or X long post)

ThreadStack is live, and here's what I haven't proven yet, so you can decide how much to rely on it.

- Running two accounts of the same provider side by side works against stand-in test sites. I haven't tested it against every real provider signed in.
- About thirty opt-in products (Cursor, Devin, Lovable, Poe and others) are tested against synthetic fixtures modeled on each site, not against signed-in pages. Some page readers are marked low confidence in the docs for that reason.
- The full-history import for ChatGPT and Claude uses the sites' own endpoints, which OpenAI and Anthropic don't document or support. It runs only when you start it, at a human pace, and stops at the first sign of a block.
- It's Chrome and Edge only for now.

The page readers I'm most confident in are the ones rated high in the docs: ChatGPT, Claude, Claude Code, Codex, and Grok on X. If capture breaks on a site you use, the diagnostic in Settings copies a report with counts only, and that's the fastest way to get it fixed.

[TK: install link]
