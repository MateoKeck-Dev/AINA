# Media: what was built and what to connect next

AINA's Listen, Watch and Scroll formats are built from the same stories and one narration rundown. Nothing is generated footage.

## What was built

### The narration rundown

`POST /api/rundown` returns the reader's briefing as segments: an intro, one segment per story, an outro. A story's segment text is its narration script (written once by Claude, or the source's headline and summary), plus its trust label when it is not "Confirmed" and the latest correction. Because a segment's audio is cached by a hash of its text, a story is voiced **once** and the same file serves Listen, Watch, Scroll clips, the audio download and the podcast feed for every reader. A correction changes the text, so it is voiced again.

| Voice | When | Cost |
|---|---|---|
| OpenAI `gpt-4o-mini-tts` | `OPENAI_API_KEY` | Recorded per character; capped by `VOICE_DAILY_CHAR_CAP`. |
| ElevenLabs `eleven_multilingual_v2` | `ELEVENLABS_API_KEY` (voice via `ELEVENLABS_VOICE_ID`) | As above. |
| macOS `say` | Development on a Mac (`NODE_ENV` not `production`) | Free; WAV. |
| The device's own voice (`speechSynthesis`) | Otherwise, or when a server voice fails or the cap is reached | Free; no downloadable file. |

### Listen

Chapters, previous/next, speed from 0.75× to 2×, the transcript of the current chapter, saving the current story, and — with a server voice — a downloadable episode (`POST /api/episode`), joined from the cached segments (MP3 frames concatenated with ID3 tags stripped after the first; WAV re-headed).

### Watch

A 1280×720 canvas programme drawn live from story data:

- a station bug, date and per-story progress marks;
- an opening rundown and a closing "You're up to date";
- per story: a **licensed photo** (through `/api/image/:id`, only from sources whose licence covers pictures), or a **map** (latitude/longitude grid with a pulsing marker and place name) when the story has coordinates, or a **chart** (magnitude bar, depth, alert level for earthquakes), or the story's takeaways;
- a **lower third** with section, trust label colour and headline;
- **captions** of the sentence being read.

"Save as video" records the canvas with `MediaRecorder` (WebM, or MP4 where the browser offers it). With a server voice the narration is mixed in through Web Audio; the device voice cannot be captured, so that video is silent.

### Scroll

At most twenty cards (8, 12 or 16 by briefing length), a progress bar, a "Play clip" per card using the story's segment, Save and Full story, and an end card. Nothing loads after the end.

### Podcast feed

With `PODCAST_FEED=1`, a reader with a personal invite gets a private RSS address keyed by an HMAC of their invite id. It lists today's briefing and, with a server voice, encloses the episode audio. Revoking the invite deletes the feed.

## Worth connecting next

In rough order of value for cost:

1. **A coastline layer for Watch maps.** Natural Earth (public domain) 1:110m land polygons, simplified to a few kilobytes of JSON, would turn the grid into a real map with no runtime cost.
2. **More picture sources with picture licences.** Wikimedia Commons files under CC BY / CC0 via its API, matched to story names, attributed on screen. Needs a per-file licence check, so keep it behind a licence filter.
3. **Open data charts.** FRED (Federal Reserve Economic Data, mostly public domain series — check each series' notes), Eurostat (reuse with attribution) and World Bank (CC BY 4.0) for small line charts under economy stories. Keyless or free-key APIs.
4. **Server-side video export.** `ffmpeg` (LGPL/GPL, self-hosted) could render the same canvas frames and narration into MP4 for readers whose browsers cannot record. Only worth it if readers ask for files.
5. **A cheaper voice for volume.** If narration cost dominates the cost report, an open-weight TTS model self-hosted (for example Piper, MIT licence) removes the per-character cost at the price of a small server.
6. **Captions as files.** Emit WebVTT from the segment text and timings so the downloaded audio and video carry captions.

None of these need a paid subscription to try; each should be added with its licence recorded the same way as a news source.
