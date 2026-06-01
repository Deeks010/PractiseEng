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
      // Release any existing stream first
      if (mediaRecorderRef.current) {
        mediaRecorderRef.current.stream.getTracks().forEach(t => t.stop());
      }

      const constraints: MediaStreamConstraints = {
        audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true,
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
    <main className="relative flex h-[100dvh] flex-col items-center justify-between bg-[#000] text-white overflow-hidden font-sans">
      
      {/* 1. Deep Space Background with Neural Depth */}
      <div className="absolute inset-0 z-0 bg-[#000]">
        {/* Subtle Shimmering Particles */}
        <div className="absolute inset-0 opacity-[0.15]">
          {[...Array(20)].map((_, i) => (
            <motion.div
              key={i}
              animate={{
                y: [0, -100, 0],
                x: [0, Math.random() * 50 - 25, 0],
                opacity: [0.1, 0.4, 0.1],
              }}
              transition={{
                duration: Math.random() * 10 + 10,
                repeat: Infinity,
                ease: "linear",
              }}
              className="absolute w-[1px] h-[1px] bg-white rounded-full"
              style={{
                top: `${Math.random() * 100}%`,
                left: `${Math.random() * 100}%`,
              }}
            />
          ))}
        </div>
        
        {/* Large slow-moving radial light */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,_rgba(225,29,72,0.03)_0%,_transparent_50%)]" />
      </div>

      {/* 2. Minimalist Professional Header */}
      <header className="w-full flex justify-between items-center z-10 p-4 sm:p-10">
        <div className="flex-1" /> 
        
        <div className="flex-1 flex flex-col items-center">
           <div className="w-1 h-1 rounded-full bg-rose-900" />
        </div>
        
        <div className="flex-1 flex items-center justify-end gap-3 sm:gap-6">
          {devices.length > 1 && (
            <select 
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="text-[8px] sm:text-[9px] font-bold uppercase tracking-widest bg-white/[0.03] backdrop-blur-xl border border-white/10 rounded-full px-3 py-1.5 text-zinc-400 focus:text-white transition focus:outline-none cursor-pointer max-w-[70px] sm:max-w-[120px] truncate"
            >
              {devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId} className="bg-black text-white uppercase">
                  {device.label || `Mic ${device.deviceId.slice(0, 4)}`}
                </option>
              ))}
            </select>
          )}
          <button onClick={() => setMessages([])} className="text-zinc-500 hover:text-white transition p-1">
            <RefreshCw size={14} />
          </button>
        </div>
      </header>

      {/* 3. The High-Def Gemini Orb (Full Brightness) */}
      <div className="flex-1 w-full flex flex-col items-center justify-center relative z-10 px-6 min-h-0">
        <div className="relative w-64 h-64 sm:w-[450px] sm:h-[450px] flex items-center justify-center">
          
          {/* Enhanced Ambient Glow */}
          <motion.div
            animate={{
              scale: isSpeaking ? [1, 1.15, 1] : [1, 1.05, 1],
              opacity: 0.6,
            }}
            transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            className={clsx(
              "absolute inset-0 rounded-full blur-[100px] transition-colors duration-1000",
              isSpeaking ? "bg-rose-500/40" : botSpeaking ? "bg-amber-500/40" : "bg-red-900/10"
            )}
          />

          {/* THE ORB CORE (No Dimming) */}
          <motion.div
            animate={{
              rotate: [0, 360],
              scale: isSpeaking ? 1 + volume * 1.5 : 1
            }}
            transition={{
              rotate: { duration: 60, repeat: Infinity, ease: "linear" },
              scale: { duration: 0.1 }
            }}
            className="w-56 h-56 sm:w-[400px] sm:h-[400px] relative flex items-center justify-center overflow-hidden drop-shadow-[0_0_80px_rgba(225,29,72,0.15)]"
            style={{
              backgroundImage: "url('/orb-bg.png')",
              backgroundSize: "cover",
              backgroundPosition: "center",
              borderRadius: "50%",
              filter: "hue-rotate(140deg)", // Shift logo to Rose/Red
            }}
          >
             {/* Dynamic Light Shine Overlay */}
             <div className="absolute inset-0 bg-gradient-to-tr from-white/10 to-transparent opacity-40 pointer-events-none" />
          </motion.div>
        </div>
      </div>

      {/* 4. Balanced Conversation Area */}
      <div className="w-full max-w-4xl z-10 px-8 sm:px-12 pb-10 flex flex-col gap-8">
        <div className="flex flex-col gap-6 max-h-[30vh] overflow-y-auto scrollbar-hide">
          {/* User Transcript */}
          <div className="flex flex-col items-start border-l border-rose-500/20 pl-6">
             <p className={clsx(
               "text-2xl sm:text-4xl font-bold tracking-tight transition-all duration-500 leading-tight",
               isSpeaking ? "text-white" : "text-zinc-500"
             )}>
               {isProcessing ? "..." : isSpeaking ? "I'm listening..." : currentTranscript || "Your dating coach is ready"}
             </p>
          </div>

          {/* Assistant Response */}
          {messages.length > 0 && messages[messages.length - 1].role === "assistant" && !isSpeaking && !isProcessing && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex flex-col items-end w-full ml-auto"
            >
              <p className="text-xl sm:text-3xl font-medium leading-relaxed text-rose-100 text-right italic">
                "{messages[messages.length - 1].content}"
              </p>
            </motion.div>
          )}
        </div>

        {/* 5. Minimalist Bottom Control */}
        <div className="w-full flex items-center justify-center pt-6">
          <button
            onClick={isSessionActive ? stopSession : startVAD}
            className={clsx(
              "p-7 rounded-full transition-all duration-700 relative group overflow-hidden border border-white/5 shadow-2xl",
              isSessionActive ? "bg-white text-black scale-110" : "bg-[#0a0a0a] text-zinc-500 hover:text-white"
            )}
          >
            {isSessionActive ? <MicOff size={24} strokeWidth={3} /> : <Mic size={24} strokeWidth={2} />}
            
            {!isSessionActive && (
              <div className="absolute inset-0 bg-gradient-to-tr from-rose-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
            )}
          </button>
        </div>
      </div>
    </main>
  );
}
