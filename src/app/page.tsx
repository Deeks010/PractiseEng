"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Mic, MicOff, RefreshCw, X, Sparkles } from "lucide-react";
import clsx from "clsx";

type Message = { role: "user" | "assistant"; content: string };

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [botSpeaking, setBotSpeaking] = useState(false);
  const [volume, setVolume] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const synthRef = useRef<SpeechSynthesis | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const silenceTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Constants for VAD
  const SILENCE_THRESHOLD = 0.02; // Slightly higher to ignore floor noise
  const SILENCE_DURATION = 1800; // ms of silence before sending (1.8s)

  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");

  useEffect(() => {
    const synth = window.speechSynthesis;
    synthRef.current = synth;

    const loadVoices = () => {
      const voices = synth.getVoices();
      setAvailableVoices(voices);
    };

    const loadDevices = async () => {
      try {
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = allDevices.filter(d => d.kind === "audioinput");
        setDevices(audioInputs);
        if (audioInputs.length > 0 && !selectedDeviceId) {
          setSelectedDeviceId(audioInputs[0].deviceId);
        }
      } catch (err) {
        console.error("Error listing devices:", err);
      }
    };

    loadVoices();
    loadDevices();
    if (synth.onvoiceschanged !== undefined) {
      synth.onvoiceschanged = loadVoices;
    }

    return () => {
      if (synthRef.current) synthRef.current.cancel();
      stopSession();
    };
  }, []);

  const speak = (text: string) => {
    if (!synthRef.current) return;
    synthRef.current.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.onstart = () => setBotSpeaking(true);
    utterance.onend = () => setBotSpeaking(false);
    
    // Explicitly search for common female voice names across different OS
    const femaleVoice = availableVoices.find((v) => {
      const name = v.name.toLowerCase();
      return (
        name.includes("female") ||
        name.includes("samantha") ||
        name.includes("victoria") ||
        name.includes("google us english") || // Usually female
        name.includes("siri") ||
        name.includes("zira") || // Windows female
        name.includes("linda") ||
        name.includes("susan") ||
        name.includes("heather")
      ) && (v.lang.startsWith("en-") || v.lang === "en");
    });

    const fallbackVoice = availableVoices.find(v => v.lang.startsWith("en")) || availableVoices[0];
    
    if (femaleVoice) {
      console.log("Selected Female Voice:", femaleVoice.name);
      utterance.voice = femaleVoice;
    } else if (fallbackVoice) {
      utterance.voice = fallbackVoice;
    }

    synthRef.current.speak(utterance);
  };

  const startVAD = async () => {
    try {
      const constraints = {
        audio: {
          deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      };
      
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      
      // Setup Web Audio for Volume Detection
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;

      // Setup MediaRecorder with quality settings
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") 
        ? "audio/webm;codecs=opus" 
        : "audio/webm";

      const mediaRecorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 128000
      });

      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        if (audioBlob.size > 10000) { // Ignore tiny clicks or short noise
           await processAudio(audioBlob);
        }
      };

      mediaRecorder.start();
      monitorVolume();
      setIsSessionActive(true);
      setCurrentTranscript("I'm listening...");
    } catch (err) {
      console.error(err);
      setCurrentTranscript("Microphone error.");
    }
  };

  const monitorVolume = () => {
    if (!analyserRef.current) return;

    const bufferLength = analyserRef.current.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    
    const checkVolume = () => {
      if (!isSessionActive && !mediaRecorderRef.current) return;
      
      analyserRef.current?.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
      const avg = sum / bufferLength / 255;
      setVolume(avg);

      if (avg > SILENCE_THRESHOLD) {
        if (!isSpeaking) setIsSpeaking(true);
        // Reset silence timeout
        if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current);
      } else {
        if (isSpeaking) {
          // If we were speaking and now it's quiet, start timer to send
          if (!silenceTimeoutRef.current) {
            silenceTimeoutRef.current = setTimeout(() => {
              handleSilenceReached();
            }, SILENCE_DURATION);
          }
        }
      }

      if (isSessionActive) requestAnimationFrame(checkVolume);
    };

    requestAnimationFrame(checkVolume);
  };

  const handleSilenceReached = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      setIsSpeaking(false);
      mediaRecorderRef.current.stop();
      // Restart recorder for next turn immediately
      audioChunksRef.current = [];
      mediaRecorderRef.current.start();
      if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current);
      silenceTimeoutRef.current = null;
    }
  };

  const processAudio = async (audioBlob: Blob) => {
    if (botSpeaking) return; // Don't process if bot is talking
    setIsProcessing(true);

    try {
      const formData = new FormData();
      formData.append("file", audioBlob, "audio.webm");

      const transcribeRes = await fetch("/api/transcribe", { method: "POST", body: formData });
      const { text } = await transcribeRes.json();
      
      if (!text || text.length < 3) throw new Error("Too short");

      setCurrentTranscript(text);
      
      const chatRes = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [...messages, { role: "user", content: text }] }),
      });
      const { reply } = await chatRes.json();

      setMessages(prev => [...prev, { role: "user", content: text }, { role: "assistant", content: reply }]);
      speak(reply);
    } catch (error) {
      console.log("Skipping silent/bad clip");
    } finally {
      setIsProcessing(false);
    }
  };

  const stopSession = () => {
    setIsSessionActive(false);
    setIsSpeaking(false);
    if (mediaRecorderRef.current) mediaRecorderRef.current.stop();
    if (audioContextRef.current) audioContextRef.current.close();
    if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current);
    mediaRecorderRef.current = null;
  };

  return (
    <main className="flex h-[100dvh] flex-col items-center justify-between bg-[#0a0a0a] text-white p-4 sm:p-12 overflow-hidden font-sans">
      <header className="w-full max-w-md flex justify-between items-center z-10 pt-2">
        <button onClick={() => setMessages([])} className="text-zinc-500 hover:text-white transition"><RefreshCw size={20} /></button>
        <div className="flex items-center gap-2">
          <div className="bg-pink-500 p-1.5 rounded-lg shadow-lg shadow-pink-500/20"><Sparkles size={14} /></div>
          <h1 className="text-sm font-bold tracking-tight uppercase">EngFlow</h1>
        </div>
        
        {/* Device Selector */}
        {devices.length > 1 && (
          <select 
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            className="text-[9px] bg-zinc-900 border border-white/10 rounded px-1.5 py-0.5 text-zinc-400 focus:outline-none focus:border-pink-500 max-w-[80px] truncate"
          >
            {devices.map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Mic ${device.deviceId.slice(0, 4)}`}
              </option>
            ))}
          </select>
        )}

        <button className="text-zinc-500 hover:text-white transition"><X size={20} /></button>
      </header>

      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-md relative min-h-0">
        {/* Animated Glow Backdrop */}
        <motion.div
          animate={{
            scale: isSpeaking || botSpeaking ? [1, 1.3, 1] : 1,
            opacity: isSessionActive ? 0.6 : 0.2,
          }}
          transition={{ duration: 2, repeat: Infinity }}
          className={clsx(
            "w-48 h-48 sm:w-72 sm:h-72 rounded-full blur-[80px] sm:blur-[100px] absolute transition-colors duration-1000",
            isSpeaking ? "bg-pink-500" : botSpeaking ? "bg-purple-600" : "bg-zinc-800"
          )}
        />
        
        {/* The Orb - Smaller on mobile */}
        <motion.div
          animate={{ scale: isSpeaking ? 1.05 + volume : 1 }}
          className={clsx(
            "w-32 h-32 sm:w-64 sm:h-64 rounded-full relative z-10 flex items-center justify-center transition-all duration-500 border border-white/10",
            isSessionActive ? "opacity-100 shadow-[0_0_30px_rgba(236,72,153,0.3)]" : "opacity-30 grayscale"
          )}
          style={{
            background: "radial-gradient(circle at 30% 30%, #1a1a1a, #000)",
          }}
        >
           {/* Inner Pulsing Pulse */}
           <AnimatePresence>
             {(isSpeaking || botSpeaking) && (
               <motion.div
                 initial={{ opacity: 0, scale: 0.8 }}
                 animate={{ opacity: 1, scale: 1 }}
                 exit={{ opacity: 0 }}
                 className="absolute inset-2 sm:inset-4 rounded-full border border-pink-500/30 bg-pink-500/5 shadow-[inset_0_0_20px_rgba(236,72,153,0.2)]"
               />
             )}
           </AnimatePresence>
           
           <div className="relative z-20 text-pink-500 opacity-80">
             {isProcessing ? <RefreshCw className="animate-spin" size={32} /> : <Sparkles size={32} />}
           </div>
        </motion.div>

        {/* Conversation Area - Scrollable and starts from top to avoid clipping */}
        <div className="mt-4 sm:mt-6 w-full px-4 sm:px-8 z-10 flex flex-col gap-6 sm:gap-10 overflow-y-auto scrollbar-hide flex-grow py-4">
          {/* User Query (Left Aligned) */}
          <div className="flex flex-col items-start w-full max-w-[95%] shrink-0 pt-2">
            <span className={clsx(
              "text-[8px] sm:text-[10px] uppercase tracking-[0.2em] font-bold mb-1 sm:mb-2 transition-colors duration-500",
              isSpeaking ? "text-pink-500" : "text-zinc-600"
            )}>
              You
            </span>
            <p className="text-xl sm:text-4xl font-black tracking-tighter text-white leading-[1.1] text-left break-words">
              {isProcessing ? "..." : isSpeaking ? "Listening..." : currentTranscript || "Ready to talk?"}
            </p>
          </div>

          {/* Bot Response (Right Aligned) */}
          {messages.length > 0 && messages[messages.length - 1].role === "assistant" && !isSpeaking && !isProcessing && (
            <motion.div 
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex flex-col items-end w-full ml-auto max-w-[95%] shrink-0"
            >
              <span className="text-[8px] sm:text-[10px] uppercase tracking-[0.2em] text-purple-500 font-bold mb-1 sm:mb-2">EngFlow</span>
              <p className="text-lg sm:text-3xl font-medium tracking-tight text-zinc-300 leading-tight text-right italic break-words">
                "{messages[messages.length - 1].content}"
              </p>
            </motion.div>
          )}
        </div>
      </div>

      <div className="w-full max-w-md flex flex-col items-center gap-4 sm:gap-6 pb-6 sm:pb-12 z-10">
        <div className="w-24 sm:w-32 h-1 bg-zinc-900 rounded-full overflow-hidden">
           <motion.div 
             animate={{ width: `${volume * 100}%` }} 
             className="h-full bg-pink-500 shadow-[0_0_10px_#ec4899]"
           />
        </div>
        
        <button
          onClick={isSessionActive ? stopSession : startVAD}
          className={clsx(
            "p-6 sm:p-8 rounded-full transition-all duration-500 shadow-2xl",
            isSessionActive ? "bg-white text-black scale-105" : "bg-zinc-800 text-white hover:bg-zinc-700"
          )}
        >
          {isSessionActive ? <MicOff size={32} /> : <Mic size={32} />}
        </button>
        <p className="text-[8px] sm:text-[10px] uppercase tracking-[0.3em] text-zinc-600 font-bold">
          {isSessionActive ? "Session Live" : "Start Practice"}
        </p>
      </div>
    </main>
  );
}
