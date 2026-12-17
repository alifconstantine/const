import type { SkydiveConfig } from "./types";

export interface LiveClientCallbacks {
  onTranscript?: (text: string, final: boolean) => void;
  onTextDelta?: (chunk: string) => void;
  onTextDone?: (fullText: string) => void;
  onStatus?: (status: string) => void;
  onError?: (message: string) => void;
  onClose?: () => void;
}

/**
 * Minimal Path A real-time WebSocket session supporting Gemini Live
 * (`BidiGenerateContent`) and OpenAI Realtime (`/v1/realtime`).
 */
export class SkydiveLiveClient {
  private ws: WebSocket | null = null;
  private provider: "gemini-live" | "openai-realtime" = "gemini-live";
  private connected = false;
  private textBuffer = "";

  constructor(private readonly callbacks: LiveClientCallbacks) {}

  public isConnected(): boolean {
    return this.connected && Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  public async connect(
    config: SkydiveConfig,
    apiKey: string,
    systemInstruction: string,
  ): Promise<void> {
    this.close();
    const model = config.liveModel.trim();
    if (!model) {
      throw new Error("NO_LIVE_MODEL");
    }
    if (!apiKey.trim()) {
      throw new Error("NO_LIVE_KEY");
    }

    this.provider =
      config.liveProvider === "openai-realtime" ? "openai-realtime" : "gemini-live";

    const url =
      config.liveEndpoint.trim() ||
      (this.provider === "openai-realtime"
        ? `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`
        : `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const wsOptions =
        this.provider === "openai-realtime"
          ? {
              headers: {
                Authorization: `Bearer ${apiKey.trim()}`,
                "OpenAI-Beta": "realtime=v1",
              },
            }
          : undefined;

      // Electron 44 / Node 22 supports WebSocket with optional init headers
      const socket = new (WebSocket as any)(url, wsOptions) as WebSocket;
      this.ws = socket;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error("Live WebSocket connection timed out"));
        }
      }, 10_000);

      socket.addEventListener("open", () => {
        this.connected = true;
        if (this.provider === "gemini-live") {
          const cleanModel = model.startsWith("models/") ? model : `models/${model}`;
          this.sendJson({
            setup: {
              model: cleanModel,
              generationConfig: {
                responseModalities: ["TEXT"],
              },
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
              inputAudioTranscription: {},
            },
          });
        } else {
          this.sendJson({
            type: "session.update",
            session: {
              type: "realtime",
              instructions: systemInstruction,
              output_modalities: ["text"],
              audio: {
                input: {
                  format: { type: "audio/pcm", rate: 24000 },
                  turn_detection: {
                    type: "server_vad",
                    silence_duration_ms: 320,
                    create_response: true,
                    interrupt_response: true,
                  },
                },
              },
            },
          });
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      });

      socket.addEventListener("message", (ev) => {
        this.handleMessage(ev.data);
      });

      socket.addEventListener("error", () => {
        const err = new Error("Live WebSocket error");
        this.callbacks.onError?.(err.message);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      socket.addEventListener("close", () => {
        this.connected = false;
        this.callbacks.onClose?.();
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error("Live WebSocket closed before handshake"));
        }
      });
    });
  }

  public sendFrame(jpegBase64: string): void {
    if (!this.isConnected()) return;
    if (this.provider === "gemini-live") {
      this.sendJson({
        realtimeInput: {
          mediaChunks: [{ mimeType: "image/jpeg", data: jpegBase64 }],
        },
      });
    } else {
      this.sendJson({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [
            {
              type: "input_image",
              image_url: `data:image/jpeg;base64,${jpegBase64}`,
            },
          ],
        },
      });
    }
  }

  public sendText(text: string): void {
    if (!this.isConnected()) return;
    this.textBuffer = "";
    if (this.provider === "gemini-live") {
      this.sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: true,
        },
      });
    } else {
      this.sendJson({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }],
        },
      });
      this.sendJson({ type: "response.create" });
    }
  }

  public sendPcm16Audio(pcm16Base64: string, sampleRate = 16000): void {
    if (!this.isConnected()) return;
    if (this.provider === "gemini-live") {
      this.sendJson({
        realtimeInput: {
          mediaChunks: [
            { mimeType: `audio/pcm;rate=${sampleRate}`, data: pcm16Base64 },
          ],
        },
      });
    } else {
      this.sendJson({
        type: "input_audio_buffer.append",
        audio: pcm16Base64,
      });
    }
  }

  public close(): void {
    this.connected = false;
    this.textBuffer = "";
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  private sendJson(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  private handleMessage(rawData: unknown): void {
    let msg: any;
    try {
      const str =
        typeof rawData === "string"
          ? rawData
          : rawData instanceof ArrayBuffer
            ? Buffer.from(rawData).toString("utf8")
            : String(rawData);
      msg = JSON.parse(str);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (this.provider === "gemini-live") {
      if (msg.setupComplete) {
        this.callbacks.onStatus?.("Gemini Live connected");
        return;
      }
      const sc = msg.serverContent;
      if (sc && typeof sc === "object") {
        const tx = sc.inputTranscription;
        if (tx?.text) {
          this.callbacks.onTranscript?.(String(tx.text), Boolean(tx.finished));
        }
        if (sc.interrupted) {
          this.textBuffer = "";
        }
        const parts = sc.modelTurn?.parts || [];
        for (const p of parts) {
          if (typeof p?.text === "string" && p.text) {
            this.textBuffer += p.text;
            this.callbacks.onTextDelta?.(p.text);
          }
        }
        if (sc.turnComplete && this.textBuffer.trim()) {
          const done = this.textBuffer.trim();
          this.textBuffer = "";
          this.callbacks.onTextDone?.(done);
        }
      }
      return;
    }

    // OpenAI Realtime events
    if (msg.type === "error") {
      this.callbacks.onError?.(String(msg.error?.message || "OpenAI Realtime error"));
    } else if (
      msg.type === "response.output_text.delta" ||
      msg.type === "response.text.delta"
    ) {
      const delta = String(msg.delta || "");
      if (delta) {
        this.textBuffer += delta;
        this.callbacks.onTextDelta?.(delta);
      }
    } else if (
      msg.type === "conversation.item.input_audio_transcription.completed"
    ) {
      if (msg.transcript) {
        this.callbacks.onTranscript?.(String(msg.transcript), true);
      }
    } else if (msg.type === "response.done") {
      if (this.textBuffer.trim()) {
        const done = this.textBuffer.trim();
        this.textBuffer = "";
        this.callbacks.onTextDone?.(done);
      }
    }
  }
}
