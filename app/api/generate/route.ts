import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "@/lib/prompts";
import { MAX_PROMPT_CHARS, clientIp, rateLimit, readJsonObject, tooManyRequests } from "@/lib/apiGuard";

export const maxDuration = 60;

export async function POST(request: Request) {
  // This endpoint spends the owner's Anthropic credits with no sign-in, so it
  // gets a rate limit and a bounded prompt (6 apps per IP per 10 minutes).
  const limited = rateLimit(`generate:${clientIp(request)}`, 6, 10 * 60_000);
  if (!limited.ok) return tooManyRequests(limited.retryAfterSec);

  const body = await readJsonObject(request);
  const prompt = body?.prompt;

  if (typeof prompt !== "string" || !prompt.trim()) {
    return Response.json({ error: "Prompt is required" }, { status: 400 });
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return Response.json({ error: `Prompt is too long (max ${MAX_PROMPT_CHARS} characters)` }, { status: 413 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY not set. Add it to .env.local and restart the dev server." },
      { status: 500 }
    );
  }

  const client = new Anthropic({ apiKey });
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const messageStream = client.messages.stream({
          model: "claude-sonnet-4-6",
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: `Generate a complete, beautiful, fully working web app for this request:\n\n"${prompt}"\n\nRemember: output ONLY the HTML document. Start with <!DOCTYPE html> and nothing else.`,
            },
          ],
        });

        for await (const chunk of messageStream) {
          if (
            chunk.type === "content_block_delta" &&
            chunk.delta.type === "text_delta"
          ) {
            controller.enqueue(encoder.encode(chunk.delta.text));
          }
        }

        controller.close();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        controller.enqueue(encoder.encode(`ERROR:${message}`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
}
