// Client-side calls to OpenAI. Runs entirely in the browser using a key
// the user pastes in on the Admin page (stored only in localStorage).

async function transcribeAudio(file, apiKey, model, onProgress) {
  if (onProgress) onProgress("Uploading audio to OpenAI for transcription…");
  const form = new FormData();
  form.append("file", file);
  form.append("model", model || "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Transcription failed (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const segments = (data.segments || []).map((s) => ({
    start: s.start,
    end: s.end,
    text: (s.text || "").trim()
  }));
  return {
    text: data.text || "",
    duration: data.duration || (segments.length ? segments[segments.length - 1].end : 0),
    segments
  };
}

function buildTimestampedTranscript(segments) {
  return segments.map((s) => `[${formatTime(s.start)}] ${s.text}`).join("\n");
}

async function summarizeAndExtractTopics(segments, apiKey, model, hints, onProgress) {
  if (onProgress) onProgress("Asking GPT for a summary and topic index…");

  const transcript = buildTimestampedTranscript(segments);
  const sys = `You analyze a transcript of a personal voice conversation between two friends. \
Return STRICT JSON only, matching this shape exactly, no markdown fences, no commentary:
{
  "title": "short descriptive title, under 8 words",
  "summary": "a 2-4 sentence summary of what was discussed",
  "topics": [
    { "name": "short topic label, 2-6 words", "timestamps": [seconds_as_numbers, ...] }
  ]
}
Rules:
- "topics" should read like a book index: 4-12 distinct topics covering the conversation.
- Each topic's "timestamps" are the moments (in seconds, as numbers) that topic comes up. Base these on the [mm:ss] markers in the transcript, converted to raw seconds.
- Do not invent timestamps outside the transcript's range.
- Keep topic names specific (e.g. "planning the Tahoe road trip", not "trip").`;

  const userMsg = `${hints && hints.title ? `Working title hint: ${hints.title}\n` : ""}Transcript (each line prefixed with its start timestamp):\n\n${transcript}`;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: model || "gpt-4o-mini",
      response_format: { type: "json_object" },
      temperature: 0.3,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: userMsg }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Summarization failed (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || "{}";
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("GPT did not return valid JSON. Try again.");
  }

  const topics = Array.isArray(parsed.topics) ? parsed.topics : [];
  const cleanTopics = topics.map((t) => ({
    name: String(t.name || "").trim() || "Untitled topic",
    timestamps: (Array.isArray(t.timestamps) ? t.timestamps : [])
      .map(Number)
      .filter((n) => !isNaN(n))
      .map((n) => snapToNearestSegmentStart(n, segments))
  })).filter((t) => t.timestamps.length > 0);

  return {
    title: String(parsed.title || "").trim() || (hints && hints.title) || "Untitled conversation",
    summary: String(parsed.summary || "").trim(),
    topics: cleanTopics
  };
}

function snapToNearestSegmentStart(seconds, segments) {
  if (!segments.length) return seconds;
  let best = segments[0].start;
  let bestDiff = Infinity;
  for (const s of segments) {
    const diff = Math.abs(s.start - seconds);
    if (diff < bestDiff) { bestDiff = diff; best = s.start; }
  }
  return best;
}
