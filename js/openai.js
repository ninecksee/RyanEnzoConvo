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
  const sys = `You analyze a transcript of a personal voice conversation between two close friends. \
Return STRICT JSON only, matching this shape exactly, no markdown fences, no commentary:
{
  "title": "short descriptive title, under 8 words",
  "summary": "a longer, 5-7 sentence summary of what was discussed. It MUST start with the words \\"The friends\\" (e.g. \\"The friends explore...\\", \\"The friends debate...\\").",
  "majorPoints": ["a longer, standalone sentence or two covering one major point, story, or argument from the conversation", "..."],
  "topics": [
    { "name": "short topic label, 2-6 words", "timestamps": ["mm:ss", "..."] }
  ]
}
Rules:
- "topics" should read like a book index: 4-12 distinct topics covering the conversation. Keep topic names specific (e.g. "planning the Tahoe road trip", not "trip").
- Each topic's "timestamps" MUST be copied VERBATIM from the [mm:ss] (or [h:mm:ss]) markers already present in the transcript, exactly as written there — do not compute, convert, or estimate a timestamp yourself, only copy bracketed labels you actually see at a moment that topic comes up.
- "majorPoints" should have 5-10 entries, each more detailed than a topic label — a real sentence or two describing one substantial point, story, or argument, in the order it came up.`;

  const userMsg = `${hints && hints.title ? `Working title hint: ${hints.title}\n` : ""}Transcript (each line prefixed with its start timestamp as [mm:ss] or [h:mm:ss]):\n\n${transcript}`;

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
    // Timestamps come back as mm:ss/h:mm:ss labels the model copied
    // verbatim from the transcript, not numbers it computed — parsing
    // them deterministically here avoids the LLM-arithmetic drift that
    // made topic timestamps unreliable.
    timestamps: (Array.isArray(t.timestamps) ? t.timestamps : [])
      .map(parseTimestampLabel)
      .filter((n) => n != null && !isNaN(n))
      .map((n) => snapToNearestSegmentStart(n, segments))
  })).filter((t) => t.timestamps.length > 0);

  const majorPoints = Array.isArray(parsed.majorPoints)
    ? parsed.majorPoints.map((p) => String(p || "").trim()).filter(Boolean)
    : [];

  return {
    title: String(parsed.title || "").trim() || (hints && hints.title) || "Untitled conversation",
    summary: String(parsed.summary || "").trim(),
    majorPoints,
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
