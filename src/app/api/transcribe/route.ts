import Groq from "groq-sdk";
import { NextResponse } from "next/server";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    console.log(`STT Debug: Received file of type ${file.type}, size: ${file.size} bytes`);

    const transcription = await groq.audio.transcriptions.create({
      file: file,
      model: "whisper-large-v3", // Using the standard Large V3 for maximum accuracy
      response_format: "json",
      language: "en",
      prompt: "This is a casual English conversation. Please transcribe the speech accurately.",
      temperature: 0.0,
    });

    console.log(`STT Debug: Transcribed text: "${transcription.text}"`);

    return NextResponse.json({ text: transcription.text });
  } catch (error: any) {
    console.error("Transcription error details:", error?.response?.data || error.message);
    return NextResponse.json({ error: "Failed to transcribe audio" }, { status: 500 });
  }
}
