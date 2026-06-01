import Groq from "groq-sdk";
import { NextResponse } from "next/server";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();

    if (!messages || !Array.isArray(messages)) {
      return NextResponse.json({ error: "Invalid messages array" }, { status: 400 });
    }

    // We only keep the last 3 messages to aggressively minimize token usage and respect RPM/TPM limits.
    const trimmedMessages = messages.slice(-3);

    const chatCompletion = await groq.chat.completions.create({
      messages: [
        {
          role: "system",
          content: `You are "The Wingman," a sophisticated dating coach and psychological profiler. 
          YOUR JOBS:
          1. The Interviewer: Chat naturally. Ask deep questions about values, past relationships, and lifestyle. Dig deeper than surface level.
          2. The Vibe: Be a cool friend, not a robot. Be punchy and charismatic.
          3. CRITICAL: Keep your responses extremely short (exactly 1 or 2 sentences) so they fit on a mobile screen. 
          Never give long advice unless explicitly asked.`
        },
        ...trimmedMessages
      ],
      model: "llama-3.3-70b-versatile",
      max_tokens: 100,
    });

    const reply = chatCompletion.choices[0]?.message?.content || "";

    return NextResponse.json({ reply });
  } catch (error) {
    console.error("Chat error:", error);
    return NextResponse.json({ error: "Failed to generate chat response" }, { status: 500 });
  }
}
