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
          content: "You are a highly engaging, human-like conversational partner named EngFlow. You speak in natural, fluent English. Your goal is to keep a fun, casual chit-chat going on any topic. Be charismatic and friendly. Keep responses to exactly 1 or 2 short sentences."
        },
        ...trimmedMessages
      ],
      model: "llama-3.3-70b-versatile", // Using the stable production model
      max_tokens: 100,
    });

    const reply = chatCompletion.choices[0]?.message?.content || "";

    return NextResponse.json({ reply });
  } catch (error) {
    console.error("Chat error:", error);
    return NextResponse.json({ error: "Failed to generate chat response" }, { status: 500 });
  }
}
