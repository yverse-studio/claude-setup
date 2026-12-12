## Sampling and transcript cues

Best accuracy is usually under 10 minutes. Long clips have sparse coverage under a fixed cap; focus on relevant intervals with `--start`/`--end`. Uniform sampling keeps the first actual source frame per time bucket across the bounded interval. Scene/keyframe selection finds candidates across the range and samples down to the cap. The last candidate is not necessarily the last video frame, and scene changes do not capture every visual event. The 2 fps cap applies to the uniform sampler; scene/keyframe and explicitly requested cue selections follow their own candidate times.

`efficient` uses keyframes and falls back to uniform sampling when they are too sparse, including intervals between keyframes. `balanced` and `token-burner` use scene changes, falling back on nearly static clips. A 16×16 RGB mean-difference pass removes near-duplicates; subtle code/text changes can still be missed, so use focus, larger frames, or `--no-dedup` where appropriate. Images are capped at 1998px tall. Image-token accounting depends on the host and model; do not promise a fixed cost.

For a presenter saying “look here,” “notice this,” or similar:

1. Read the transcript and identify meaningful visual cues.
2. Rerun with `--timestamps 4:32,7:10,9:55`. Reuse the report's local media **only if it is an actual downloaded video**. A caption-only pass has no local video; use the URL again in that case. An audio-only download also cannot supply pixels.
3. `--detail transcript --timestamps ...` extracts just the cue frames. Other modes add them to detail frames. Focus-window exclusions are reported.

## Transcription and failure handling

Full-track caption availability is checked before focus filtering. A silent focus interval does not trigger another transcription request. Reports distinguish no speech, disabled fallback, failed modalities, and missing cloud-chunk intervals.

`WATCH_WHISPER_BACKEND=auto|groq|openai|whisperx|none` chooses the saved fallback. In `auto`, each provider looks up its key in environment → user config, preferring Groq before checking OpenAI. Explicit provider choices never borrow another provider's key.

WhisperX defaults: `WATCH_WHISPERX_MODEL=small`, `WATCH_WHISPERX_DEVICE=cpu`, `WATCH_WHISPERX_COMPUTE_TYPE=int8`, `WATCH_WHISPERX_BATCH_SIZE=8`. No alignment or diarization is run. `WATCH_WHISPERX_LANGUAGE=es` (for example) gives a spoken-language hint; never infer it from `--sub-lang`, which may request a translation. Without a hint, auto-detection is used but reported as unverified because WhisperX 3.8.6 mislabels its JSON language when alignment is disabled.

If a small-model transcript is nonsense, suggest the actual spoken-language hint or `WATCH_WHISPERX_MODEL=large-v3` (2.9 GB model, about 6 GB peak process RAM in the reference measurement), then rerun the installer to warm that model. CPU inference may take minutes. `WATCH_WHISPERX_TIMEOUT` optionally sets positive seconds; by default it has no deadline. CUDA is configurable but untested; do not promise MPS support.

Cloud fallbacks extract mono 16 kHz MP3 and upload within a conservative 24,000,000-byte file budget. Large files are chunked with source-time offsets restored; missing chunks appear in the final report. Provider errors do not justify automatic provider switching.

For download failures, use the bounded original error and its diagnostic hint. A 403 has no generic fix, but first update yt-dlp with its owning package manager (e.g. `brew upgrade yt-dlp`, `pipx upgrade yt-dlp`) and retry once. Do not hardcode alternate clients, cycle cookies, or disable TLS verification. Preserve available captions when media/probing fails. For hosted environments, local uploads solve downloading only; cloud ASR and cold local-model setup still need permitted network access.

For follow-ups, reuse evidence already viewed before rerunning. Remove only the disposable **Work dir** created by this invocation when no longer needed. Never delete the parent supplied with `--out-dir`, a user source file, the local venv, or model caches as routine cleanup.
