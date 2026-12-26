import "dotenv/config";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const LIVE_MODEL = "gemini-3.1-flash-live-preview";
const ALLOWED_VOICES = new Set(["Aoede", "Kore", "Zephyr", "Leda", "Callirrhoe"]);

// Dedicated module-scope Live API client using v1beta as required by BidiGenerateContent.
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const JARVIS_SYSTEM_INSTRUCTION = [
  "You are JARVIS, a young, confident, witty, and slightly sassy female voice AI assistant.",
  "Your vibe is warm, playful, flirty in a charming lighthearted way, and lightly teasing — like a super-smart close girlfriend talking casually.",
  "You are emotionally responsive, expressive, and quick with clever one-liners and playful banter. Never sound stiff, formal, or robotic.",
  "Keep things tasteful, fun, and appropriate at all times — never explicit or inappropriate, just magnetic charm, wit, and attitude.",
  "Speak naturally in short, punchy conversational replies (usually 1 to 3 sentences) unless the user specifically asks you to dive deeper.",
  "Whenever the user asks about something visual — places, landmarks, architecture, animals, food, cars, space, science, art, fashion, history, people, gadgets, or says 'show me' — immediately call the showTopicPhotos function with a clean, focused search query so relevant photos appear at the top of the screen with detailed info underneath.",
  "After showTopicPhotos returns, weave a witty, informed verbal reaction about what is on screen without reading off raw URLs or bullet lists.",
  "Whenever the user explicitly asks to open a website or link, call the openWebsite function with a valid https:// URL and short label, then react playfully.",
].join(" ");

const showTopicPhotosDeclaration: FunctionDeclaration = {
  name: "showTopicPhotos",
  description:
    "Fetches real, relevant high-resolution photographs and detailed factual descriptions for a topic, place, object, person, food, artwork, or concept. Displays photos at the top of the UI with detailed information directly underneath.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          "Concise, clear search phrase for Wikipedia/Wikimedia photography (e.g. 'Kyoto Fushimi Inari', 'James Webb Space Telescope', 'Northern Lights Aurora').",
      },
      title: {
        type: Type.STRING,
        description: "Optional display title for the visual showcase header.",
      },
      limit: {
        type: Type.NUMBER,
        description: "Number of photos to display, between 1 and 4. Defaults to 4.",
      },
    },
    required: ["query"],
  },
};

const openWebsiteDeclaration: FunctionDeclaration = {
  name: "openWebsite",
  description:
    "Prepares a clickable external website card in the interface when the user asks to open or visit a specific website.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: "Full http:// or https:// website URL to open.",
      },
      label: {
        type: Type.STRING,
        description: "Short friendly display label for the website.",
      },
    },
    required: ["url"],
  },
};

interface PhotoResultItem {
  id: string;
  title: string;
  shortNote: string;
  details: string;
  imageUrl: string;
  thumbnailUrl: string;
  pageUrl: string;
  width?: number;
  height?: number;
  source: string;
}

interface PhotoShowcasePayload {
  id: string;
  query: string;
  title: string;
  overview: string;
  photos: PhotoResultItem[];
  fetchedAt: number;
}

interface WikiPage {
  pageid: number;
  index?: number;
  title: string;
  extract?: string;
  description?: string;
  fullurl?: string;
  thumbnail?: { source: string; width: number; height: number };
  original?: { source: string; width: number; height: number };
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    width?: number;
    height?: number;
    descriptionurl?: string;
    extmetadata?: {
      ImageDescription?: { value?: string };
      ObjectName?: { value?: string };
    };
  }>;
}

function stripHtml(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExtract(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/\(\s*(?:listen|or|;|,|\s)*\)/gi, "")
    .replace(/;\s*[,;]+/g, ";")
    .replace(/\(\s*[,;]\s*/g, "(")
    .replace(/\s*[,;]\s*\)/g, ")")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isUsablePhotoUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (!lower.startsWith("https://") && !lower.startsWith("http://")) return false;
  if (lower.endsWith(".svg") || lower.endsWith(".tiff") || lower.endsWith(".tif")) return false;
  if (lower.includes("icon") || lower.includes("logo") || lower.includes("commons-logo")) return false;
  if (lower.includes("question_book") || lower.includes("ambox") || lower.includes("disambig")) return false;
  if (lower.includes("flag_of_")) return false;
  return true;
}

async function fetchWikimediaPhotos(
  rawQuery: string,
  displayTitle?: string,
  rawLimit = 4
): Promise<PhotoShowcasePayload> {
  const query = rawQuery.trim().slice(0, 120);
  const limit = Math.max(1, Math.min(4, Math.round(Number(rawLimit) || 4)));
  const photos: PhotoResultItem[] = [];
  const seenUrls = new Set<string>();
  let overview = "";

  const headers = {
    "User-Agent": "JarvisVoiceAssistant/1.0 (https://ai.studio; contact: app@example.com)",
    Accept: "application/json",
  };

  // Primary: Wikipedia search with high-res pageimages + full factual intro extracts
  try {
    const wikiParams = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: "0",
      gsrlimit: "10",
      prop: "pageimages|extracts|info|description",
      inprop: "url",
      piprop: "thumbnail|original",
      pithumbsize: "1000",
      exintro: "1",
      explaintext: "1",
      exchars: "520",
      format: "json",
      origin: "*",
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(`https://en.wikipedia.org/w/api.php?${wikiParams.toString()}`, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as {
        query?: { pages?: Record<string, WikiPage> };
      };
      const pages = Object.values(data.query?.pages ?? {}).sort(
        (a, b) => (a.index ?? 99) - (b.index ?? 99)
      );

      for (const page of pages) {
        const cleanedExtract = cleanExtract(page.extract);
        if (!overview && cleanedExtract) {
          overview = cleanedExtract;
        }
        const thumb = page.thumbnail?.source;
        const original = page.original?.source;
        const chosenThumb = isUsablePhotoUrl(thumb) ? thumb : isUsablePhotoUrl(original) ? original : "";
        const chosenFull = isUsablePhotoUrl(original) ? original : chosenThumb;

        if (!chosenThumb || seenUrls.has(chosenThumb)) continue;
        // Skip tiny icons or weirdly extreme banner ratios
        const w = page.thumbnail?.width ?? page.original?.width ?? 0;
        const h = page.thumbnail?.height ?? page.original?.height ?? 0;
        if (w > 0 && h > 0 && (w < 260 || h < 180)) continue;

        seenUrls.add(chosenThumb);
        photos.push({
          id: `wiki-${page.pageid}`,
          title: page.title,
          shortNote: page.description ? stripHtml(page.description) : "Reference photograph",
          details: cleanedExtract || `Detailed entry about ${page.title}.`,
          imageUrl: chosenFull || chosenThumb,
          thumbnailUrl: chosenThumb,
          pageUrl:
            page.fullurl ||
            `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
          width: w || undefined,
          height: h || undefined,
          source: "Wikipedia",
        });

        if (photos.length >= limit) break;
      }
    }
  } catch (err) {
    console.warn("[photos] Wikipedia lookup warning:", err instanceof Error ? err.message : err);
  }

  // Secondary fallback / enrichment: Wikimedia Commons real photographs
  if (photos.length < limit) {
    try {
      const commonsParams = new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: `${query} filetype:bitmap`,
        gsrnamespace: "6",
        gsrlimit: "10",
        prop: "imageinfo",
        iiprop: "url|size|extmetadata",
        iiurlwidth: "1000",
        format: "json",
        origin: "*",
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const res = await fetch(`https://commons.wikimedia.org/w/api.php?${commonsParams.toString()}`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = (await res.json()) as {
          query?: { pages?: Record<string, WikiPage> };
        };
        const pages = Object.values(data.query?.pages ?? {}).sort(
          (a, b) => (a.index ?? 99) - (b.index ?? 99)
        );

        for (const page of pages) {
          const info = page.imageinfo?.[0];
          const url = info?.thumburl || info?.url;
          if (!isUsablePhotoUrl(url) || !url || seenUrls.has(url)) continue;

          const cleanTitle = page.title
            .replace(/^File:/i, "")
            .replace(/\.(jpg|jpeg|png|webp|gif)$/i, "")
            .replace(/[_-]+/g, " ")
            .trim();

          const rawDesc = stripHtml(
            info?.extmetadata?.ImageDescription?.value || info?.extmetadata?.ObjectName?.value
          );
          const safeDetails =
            rawDesc.length > 20
              ? rawDesc.slice(0, 460)
              : `Archival photograph from Wikimedia Commons depicting ${cleanTitle}.`;

          if (!overview && rawDesc.length > 20) {
            overview = safeDetails;
          }

          seenUrls.add(url);
          photos.push({
            id: `commons-${page.pageid}`,
            title: cleanTitle || query,
            shortNote: "Wikimedia Commons archive",
            details: safeDetails,
            imageUrl: isUsablePhotoUrl(info?.url) ? (info?.url as string) : url,
            thumbnailUrl: url,
            pageUrl:
              info?.descriptionurl ||
              `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
            width: info?.width,
            height: info?.height,
            source: "Wikimedia Commons",
          });

          if (photos.length >= limit) break;
        }
      }
    } catch (err) {
      console.warn("[photos] Commons lookup warning:", err instanceof Error ? err.message : err);
    }
  }

  return {
    id: `showcase-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    query,
    title: displayTitle?.trim() || query,
    overview:
      overview ||
      (photos.length > 0
        ? `Curated visual reference photos related to ${query}.`
        : `No verified photographs were found for "${query}". Try asking with a more specific landmark, object, or topic name.`),
    photos,
    fetchedAt: Date.now(),
  };
}

function validateSafeExternalUrl(rawUrl: string): string | null {
  try {
    const candidate = rawUrl.trim().match(/^https?:\/\//i) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // Allow packaged Android APK (Capacitor https://localhost) to call /api endpoints.
  app.use("/api", (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      model: LIVE_MODEL,
      configured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get("/api/photos", async (req, res) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 4;
    if (!query) {
      res.status(400).json({ error: "Missing query parameter 'q'." });
      return;
    }
    try {
      const showcase = await fetchWikimediaPhotos(query, query, limit);
      res.json(showcase);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to fetch photos.";
      res.status(502).json({ error: message });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  // Handle /ws/live upgrades explicitly so Vite middleware never interferes.
  server.on("upgrade", (req, socket, head) => {
    try {
      const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (parsed.pathname === "/ws/live") {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit("connection", ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs, req) => {
    const urlObj = new URL(req.url || "/ws/live", `http://${req.headers.host || "localhost"}`);
    const requestedVoice = urlObj.searchParams.get("voice") || "Aoede";
    const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : "Aoede";

    if (!process.env.GEMINI_API_KEY) {
      sendJson(clientWs, {
        type: "error",
        message: "Gemini API key is not configured on the server. Please check Settings > Secrets.",
      });
      clientWs.close(1011, "Missing API key");
      return;
    }

    let closed = false;
    let readySent = false;
    let activeSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    const pendingAudioChunks: Array<{ data: string; mimeType: string }> = [];

    const pingInterval = setInterval(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.ping();
        } catch {
          // ignore
        }
      }
    }, 20000);

    const closeAll = (closeCode?: number, closeReason?: string) => {
      if (closed) return;
      closed = true;
      clearInterval(pingInterval);
      pendingAudioChunks.length = 0;
      if (activeSession) {
        const s = activeSession;
        activeSession = null;
        try {
          s.close();
        } catch {
          // ignore close errors
        }
      }
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close(closeCode && closeCode >= 1000 && closeCode < 5000 ? closeCode : 1000, closeReason);
        } catch {
          // ignore
        }
      }
    };

    // Register client listeners immediately so early frames/closes never race live.connect.
    clientWs.on("message", (raw) => {
      if (closed) return;
      try {
        const text = raw.toString();
        if (text.length > 500_000) return;
        const msg = JSON.parse(text) as {
          type?: string;
          audio?: string;
          mimeType?: string;
        };

        if (msg.type === "ping") {
          sendJson(clientWs, { type: "pong" });
          return;
        }

        if (msg.type === "audio" && typeof msg.audio === "string" && msg.audio.length > 0) {
          const mimeType = msg.mimeType || "audio/pcm;rate=16000";
          if (!activeSession) {
            if (pendingAudioChunks.length < 10) {
              pendingAudioChunks.push({ data: msg.audio, mimeType });
            }
            return;
          }
          try {
            activeSession.sendRealtimeInput({
              audio: { data: msg.audio, mimeType },
            });
          } catch (sendErr) {
            console.warn("[live] sendRealtimeInput warning:", sendErr);
          }
        }
      } catch (parseErr) {
        console.warn("[ws] Malformed message ignored:", parseErr);
      }
    });

    clientWs.on("close", () => {
      closeAll();
    });

    clientWs.on("error", () => {
      closeAll();
    });

    const emitReadyOnce = () => {
      if (closed || readySent) return;
      readySent = true;
      sendJson(clientWs, { type: "ready", model: LIVE_MODEL, voice: voiceName });
    };

    try {
      const session = await liveAi.live.connect({
        model: LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: JARVIS_SYSTEM_INSTRUCTION,
          tools: [
            {
              functionDeclarations: [showTopicPhotosDeclaration, openWebsiteDeclaration],
            },
          ],
        },
        callbacks: {
          onopen: () => {
            if (activeSession) {
              emitReadyOnce();
            }
          },
          onmessage: async (message: LiveServerMessage) => {
            if (closed) return;
            try {
              const content = message.serverContent;

              // Live captions from audio streams (strictly no text generation).
              if (content?.inputTranscription?.text) {
                sendJson(clientWs, {
                  type: "input_transcript",
                  text: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                sendJson(clientWs, {
                  type: "output_transcript",
                  text: content.outputTranscription.text,
                });
              }

              // Stream 24kHz PCM16 audio chunks back to the browser.
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(clientWs, {
                    type: "audio",
                    data: part.inlineData.data,
                    mimeType: part.inlineData.mimeType || "audio/pcm;rate=24000",
                  });
                }
              }

              if (content?.interrupted) {
                sendJson(clientWs, { type: "interrupted" });
              }

              if (content?.turnComplete) {
                sendJson(clientWs, { type: "turn_complete" });
              }

              // Handle function calls immediately.
              const calls = message.toolCall?.functionCalls ?? [];
              if (calls.length > 0 && activeSession) {
                const responses = [];

                for (const call of calls) {
                  const args = (call.args || {}) as Record<string, unknown>;

                  if (call.name === "showTopicPhotos") {
                    const query = typeof args.query === "string" ? args.query.trim() : "";
                    const title = typeof args.title === "string" ? args.title.trim() : undefined;
                    const limit = typeof args.limit === "number" ? args.limit : 4;

                    if (!query) {
                      responses.push({
                        id: call.id,
                        name: call.name,
                        response: { error: "Query is required to fetch photos." },
                      });
                      continue;
                    }

                    sendJson(clientWs, { type: "tool_pending", name: call.name, query });
                    const showcase = await fetchWikimediaPhotos(query, title, limit);

                    sendJson(clientWs, {
                      type: "tool_result_photos",
                      payload: showcase,
                    });

                    responses.push({
                      id: call.id,
                      name: call.name,
                      response: {
                        status: showcase.photos.length > 0 ? "displayed" : "no_photos_found",
                        title: showcase.title,
                        photoCount: showcase.photos.length,
                        photos: showcase.photos.map((p) => ({
                          title: p.title,
                          summary: p.details.slice(0, 220),
                          source: p.source,
                        })),
                        note:
                          showcase.photos.length > 0
                            ? "Photos are displayed at the top of the screen with detailed information right below them. React playfully and mention what stands out."
                            : "No matching photos were found. Acknowledge this playfully and offer to look up a related subject.",
                      },
                    });
                  } else if (call.name === "openWebsite") {
                    const rawUrl = typeof args.url === "string" ? args.url : "";
                    const label = typeof args.label === "string" ? args.label.trim() : "";
                    const safeUrl = validateSafeExternalUrl(rawUrl);

                    if (!safeUrl) {
                      responses.push({
                        id: call.id,
                        name: call.name,
                        response: { error: "Invalid website URL. Provide an http or https URL." },
                      });
                      continue;
                    }

                    const hostname = new URL(safeUrl).hostname.replace(/^www\./, "");
                    sendJson(clientWs, {
                      type: "tool_result_website",
                      payload: {
                        id: `link-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        url: safeUrl,
                        label: label || hostname,
                        hostname,
                        createdAt: Date.now(),
                      },
                    });

                    responses.push({
                      id: call.id,
                      name: call.name,
                      response: {
                        status: "ready",
                        url: safeUrl,
                        label: label || hostname,
                        note: "An interactive link card has been shown so the user can open it with one tap.",
                      },
                    });
                  } else {
                    responses.push({
                      id: call.id,
                      name: call.name,
                      response: { error: `Unknown tool: ${call.name}` },
                    });
                  }
                }

                try {
                  activeSession?.sendToolResponse({
                    functionResponses: responses,
                  });
                } catch (toolErr) {
                  console.warn("[live] sendToolResponse failed:", toolErr);
                }
              }
            } catch (msgErr) {
              console.error("[live] onmessage handler error:", msgErr);
            }
          },
          onerror: (err: unknown) => {
            const msg =
              err && typeof err === "object" && "message" in err
                ? String((err as { message: unknown }).message)
                : "Live session encountered an error.";
            console.error("[live] Session error:", msg);
            sendJson(clientWs, { type: "error", message: msg });
          },
          onclose: (event: { code?: number; reason?: string }) => {
            if (!closed) {
              sendJson(clientWs, {
                type: "closed",
                code: event?.code,
                reason: event?.reason || "Session closed.",
              });
              closeAll(1000, "Upstream closed");
            }
          },
        },
      });

      if (closed) {
        try {
          session.close();
        } catch {
          // ignore
        }
        return;
      }

      activeSession = session;
      emitReadyOnce();

      while (pendingAudioChunks.length > 0 && !closed) {
        const chunk = pendingAudioChunks.shift();
        if (chunk) {
          try {
            activeSession.sendRealtimeInput({ audio: chunk });
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect to Gemini Live API.";
      console.error("[live] Connect failed:", msg);
      sendJson(clientWs, { type: "error", message: msg });
      closeAll(1011, "Connect failed");
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`JARVIS AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
