# Voice transcription

How Taskdesk turns voice messages and dictation into text, on a computer and on a server. Each person picks it in **Settings › Voice** (⌘K "Voice"), laid out like T3 Code's: one **Transcribe with** choice, **Silence filtering**, **Remove filler words**, **Clean up transcripts** (on by default: a fast, cheap model of your main AI provider, Sonnet on Claude, at low effort; only text, never audio), **Microphone** and **Your dictionary**. Everything else picks itself. An agent can set it up too (`GET /api/speech`, the setup checklist's "Speech to text" item); the API also takes the finer settings the page does not show (language, translate, aliases, clean-up model and instructions).

Maintainers: how the cloud models were picked and tested is in [maintainers/voice-transcription.md](maintainers/voice-transcription.md).

## Transcribe with

| Choice | What runs | Leaves the machine |
| --- | --- | --- |
| **A model on this machine** | A downloaded speech model run by [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) (the `transcribe-cpp` npm package, prebuilt for macOS, Windows and Linux x64/arm64) in a worker process (`server/speech/`). | Nothing |
| **Apple speech** (Mac, macOS 26) | Apple's on-device `SpeechAnalyzer` through the helper `~/.taskdesk/bin/taskdesk-applespeech` (`native/applespeech.swift`, built by `install.sh`). The iPhone app has the same choice for its own mic (iOS 26). | Nothing |
| **Cloud** | OpenAI, OpenRouter, xAI, ElevenLabs, or your own OpenAI-compatible server (speaches/faster-whisper, LocalAI, vLLM), with your key. | The recording |
| **Automatic** (default) | A downloaded model when there is one, else what Taskdesk did before (table below). | Depends |
| **Off** | Nothing; the mic is hidden. | |

## On your own device

When Taskdesk runs on a server, Settings › Voice has two parts: this device and the Taskdesk server.

- **This Mac** (the desktop app on a Mac): *Transcribe with › On this Mac › Apple Speech* makes the text of a dictation (hold fn, the reply box's mic) on the Mac with Apple's built-in speech to text (macOS 26). The audio stays on the Mac; only the text goes to Taskdesk for your dictionary, the filler words and the clean-up. Your other devices keep the server's choice. The phone app has the same choice for its own mic (Behavior › Voice).
- **Microphone**: your microphones in your order; voice input uses the first one that is connected. Kept per device (this browser, or the desktop app).
- **Taskdesk server**: what the server keeps for all your devices: its engine, Silence filtering, Remove filler words, Clean up transcripts and your dictionary.

## Local models

The list is a pinned catalog (`server/speech/catalog.json`, from Handy's `@handy-computer/models`): Parakeet, Canary, Whisper, Voxtral, Qwen3-ASR, Moonshine and more, each with its Hugging Face revision, size and SHA-256. A model downloads on the person's click into `<data>/speech/models` (resumed after a stop, checked before use; a copy in the Hugging Face cache or the Handy app is linked instead). On a shared server only admins download or delete models; everyone can pick one.

Transcribe with lists the catalog's three picks for the person's languages, **Recommended**, **Faster** and **More accurate** (plus models already downloaded); picking one downloads and selects it. The picks come from the person's languages ("Your languages") and the hardware tier (CPU or GPU), using Handy's reference benchmarks (word error per language, seconds per 30 s of speech). The rules are T3 Code's (`recommend` in `server/speech/catalog.ts`).

A fresh server with no speech to text at all downloads the recommended model for English and German once, a minute after start (`speechFirstRun` in `server/dictate.ts`; `TASKDESK_SPEECH_AUTO=off` stops it).

Measured on an 8-core server CPU (no GPU): Canary 180M Flash about 0.7 s, Parakeet Ultra about 1.2 s for a 10–20 s voice message.

## After the engine

Every engine's text gets the same fixes:

- **Silence filtering**: silence and noise are dropped before the model hears them (Silero VAD for local models, a loudness check before a cloud call), so no words are invented for them.
- **Your dictionary**: names and words in your spelling, with aliases ("task desk" → Taskdesk). Local models that support it also get the words as vocabulary.
- **Remove filler words**: um, uh, äh and the like, without a model.
- **Clean-up**: a language model fixes punctuation and false starts, never translates. It runs on a cheap model of the person's main provider (the default for new tasks): Sonnet on Claude, the cheap open model on OpenRouter, the chosen model of Ollama, LM Studio or a custom endpoint (`mainCleanupModel` in `server/speech/llm.ts`). Codex or Antigravity as the main provider, or a failed call: the earlier path (the local Qwen model on a Mac, else OpenAI with the server's key). About 2 s on Sonnet.

**Hardware** picks itself (GPU when there is one, the model leaves memory 15 minutes after the last use); an admin can change it through `POST /api/speech/machine`.

## Automatic without a downloaded model

| Use | First engine | Backup |
| --- | --- | --- |
| Voice message (sent at once, transcribed afterwards) | Mistral Voxtral Small Transcribe 3.0 through the person's own OpenRouter key (`OPENROUTER_API_KEY` provider key, or `TASKDESK_SECRET_OPENROUTER_KEY` for the whole server) | OpenAI `gpt-transcribe`, started at the same time; used alone when Voxtral fails, takes more than 20 s, or its text is far too short. When both answer, OpenAI `gpt-4.1-mini` merges the two transcripts into one (it waits at most 5 s for the backup) |
| Live dictation (text into the reply box) | OpenAI `gpt-transcribe` (about 1 s); Voxtral when the server has no OpenAI key | `whisper-1` when the text is far too short |
| Mac | whisper.cpp large-v3-turbo on the Mac itself; nothing leaves the machine (never OpenRouter; OpenAI only with `TASKDESK_SECRET_OPENAI_KEY`) | |

Without an OpenRouter key, voice messages use `gpt-transcribe` like dictation. Settings: `TASKDESK_VOICE_STT_MODEL` (an OpenRouter speech model, or `off`), `TASKDESK_STT_MODEL`, `TASKDESK_STT_RETRY_MODEL`, `TASKDESK_VOICE_STT_WAIT_MS`, `TASKDESK_VOICE_MERGE_WAIT_MS`.

**Too-short check** (`looksCut` in `server/dictate.ts`): complete transcripts have 2.3 or more words per second of loud audio. Transcripts with skipped sentences had 0.3 to 0.9. Below 1.2 words per second (and at least 4 s of speech), the next engine transcribes the recording again, and the longer text wins.

## Credits

The model picker, recommendation rules, filler-word lists and the dictionary's matching follow [T3 Code](https://github.com/pingdotgg/t3code) (MIT). Models and benchmarks: [Handy](https://github.com/cjpais/Handy). Engine: transcribe.cpp (MIT).
