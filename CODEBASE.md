# EngFlow AI - English Practice App

This codebase is a real-time conversational English tutoring application designed to run perfectly on the free tiers of Groq API and browser technologies.

## How it Works (The Flow)

1. **The Ear (Listening & VAD)**
   - The user interface uses `@ricky0123/vad-web` to listen to the user's microphone.
   - It runs a local neural network in the browser (Silero VAD) to detect when the user is speaking and when they stop.
   - Once it detects that the user has stopped speaking, it automatically packages the audio segment and sends it to the backend.

2. **The Scribe (Transcription)**
   - The audio is sent to `/api/transcribe`.
   - This route uses the `groq-sdk` to send the audio to Groq's `whisper-large-v3-turbo` model.
   - Whisper returns the text (Speech-to-Text) in under 500ms.

3. **The Brain (LLM & Conversation)**
   - The transcribed text is added to the conversation history and sent to `/api/chat`.
   - The backend uses Groq's `llama-3.1-8b-instant` model.
   - **Optimization:** To avoid hitting Groq's free tier token limits (6,000 TPM), the backend trims the conversation history to only the last 3 messages. It also forces the LLM (via System Prompt and `max_tokens`) to reply in 1-2 short sentences.
   - The bot acts as an English tutor, gently correcting mistakes and continuing the chat.

4. **The Voice (TTS)**
   - The LLM's text response is sent back to the frontend.
   - The frontend immediately uses the browser's built-in `window.speechSynthesis` API to read the text aloud to the user (Text-to-Speech).
   - This requires no API keys and has zero latency.

## Getting Started

1. Rename `.env.example` to `.env`.
2. Get a free API key from [console.groq.com](https://console.groq.com).
3. Paste it in `.env` as `GROQ_API_KEY`.
4. Run `npm run dev` to start the app.
