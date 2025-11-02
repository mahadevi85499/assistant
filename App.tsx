
import React, { useState, useRef, useCallback, useEffect } from 'react';
// Fix: Removed `LiveSession` from import as it is not an exported member of `@google/genai`.
import type { LiveServerMessage, Content } from '@google/genai';
import { startConversation, createPcmBlob, decode, decodeAudioData, getCommandForApp, sendToWebhook, sendChatMessage } from './services/geminiService';
import type { TranscriptEntry } from './types';
import { MicrophoneIcon, StopIcon, LoadingSpinner, SettingsIcon, SendIcon } from './components/icons';

// Fix: Infer `LiveSession` type from `startConversation` return type because it's not exported from the library.
type LiveSession = Awaited<ReturnType<typeof startConversation>>;

const VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir'];

const SettingsModal: React.FC<{
    isOpen: boolean;
    onClose: () => void;
    webhookUrl: string;
    setWebhookUrl: (url: string) => void;
    selectedVoice: string;
    setSelectedVoice: (voice: string) => void;
}> = ({ isOpen, onClose, webhookUrl, setWebhookUrl, selectedVoice, setSelectedVoice }) => {
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50 transition-opacity" onClick={onClose}>
            <div className="bg-gray-800 rounded-2xl shadow-2xl p-6 md:p-8 w-full max-w-md border border-gray-700" onClick={(e) => e.stopPropagation()}>
                <h2 className="text-2xl font-bold text-indigo-400 mb-6 text-center">Settings</h2>
                <div className="space-y-6">
                    <div>
                        <label htmlFor="webhook-url" className="block text-sm font-medium text-gray-300 mb-2">
                            Webhook URL
                        </label>
                        <input
                            type="url"
                            id="webhook-url"
                            value={webhookUrl}
                            onChange={(e) => setWebhookUrl(e.target.value)}
                            placeholder="https://your-webhook-url.com"
                            className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg shadow-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm"
                        />
                    </div>
                    <div>
                        <label htmlFor="voice-select" className="block text-sm font-medium text-gray-300 mb-2">
                            Assistant Voice
                        </label>
                        <select
                            id="voice-select"
                            value={selectedVoice}
                            onChange={(e) => setSelectedVoice(e.target.value)}
                            className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm"
                        >
                            {VOICES.map((voice) => (
                                <option key={voice} value={voice}>{voice}</option>
                            ))}
                        </select>
                    </div>
                </div>
                <div className="mt-8 text-center">
                    <button
                        onClick={onClose}
                        className="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 rounded-lg text-white font-semibold transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-gray-800 focus:ring-indigo-500"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>
    );
};


const WebhookDisplay: React.FC<{ payload: object | string | null }> = ({ payload }) => {
    if (!payload) return null;

    const displayContent = typeof payload === 'string'
        ? payload
        : JSON.stringify(payload, null, 2);

    return (
        <div className="bg-gray-800/50 p-4 rounded-lg mt-4 border border-teal-500/50 shadow-lg">
            <h3 className="text-sm font-semibold text-teal-400 mb-2">Data Sent to Webhook</h3>
            <pre className="bg-black/50 text-cyan-400 p-3 rounded-md font-mono text-sm overflow-x-auto">
                <code>{displayContent}</code>
            </pre>
            <p className="text-xs text-gray-400 mt-2">This payload was sent to the configured webhook URL.</p>
        </div>
    );
};

const TranscriptDisplay: React.FC<{ transcripts: TranscriptEntry[] }> = ({ transcripts }) => {
    const endOfMessagesRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [transcripts]);

    return (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-900/50 rounded-lg">
            {transcripts.length === 0 && (
                <div className="flex justify-center items-center h-full">
                    <p className="text-gray-500">Press the microphone or type a message to start.</p>
                </div>
            )}
            {transcripts.map((entry, index) => (
                <div key={index} className={`flex ${entry.speaker === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-xs md:max-w-md lg:max-w-lg px-4 py-2 rounded-xl ${entry.speaker === 'user' ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-200'}`}>
                        <p>{entry.text}</p>
                    </div>
                </div>
            ))}
            <div ref={endOfMessagesRef} />
        </div>
    );
};

export default function App() {
    const [isConnecting, setIsConnecting] = useState(false);
    const [isListening, setIsListening] = useState(false);
    const [isThinking, setIsThinking] = useState(false); // For text-based chat
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
    const [webhookPayload, setWebhookPayload] = useState<object | string | null>(null);
    const [webhookUrl, setWebhookUrl] = useState('https://webhook.site/230b8edb-90d5-4a4f-a2de-d34e92c07d41');
    const [selectedVoice, setSelectedVoice] = useState('Zephyr');
    const [chatInput, setChatInput] = useState('');
    const [error, setError] = useState<string | null>(null);

    const sessionRef = useRef<LiveSession | null>(null);
    const inputAudioContextRef = useRef<AudioContext | null>(null);
    const outputAudioContextRef = useRef<AudioContext | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
    
    const currentInputTranscriptionRef = useRef('');
    const currentOutputTranscriptionRef = useRef('');
    const nextAudioStartTimeRef = useRef(0);

    const playAudio = useCallback(async (audioData: string) => {
        if (!outputAudioContextRef.current) return;
        
        const decodedData = decode(audioData);
        const audioBuffer = await decodeAudioData(decodedData, outputAudioContextRef.current, 24000, 1);
        
        const now = outputAudioContextRef.current.currentTime;
        let startTime = nextAudioStartTimeRef.current;

        if (now > startTime) {
            startTime = now;
        }

        const source = outputAudioContextRef.current.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(outputAudioContextRef.current.destination);
        source.start(startTime);

        nextAudioStartTimeRef.current = startTime + audioBuffer.duration;
    }, []);

    const onMessage = useCallback(async (message: LiveServerMessage) => {
        if (message.serverContent?.outputTranscription) {
            currentOutputTranscriptionRef.current += message.serverContent.outputTranscription.text;
        }
        if (message.serverContent?.inputTranscription) {
            currentInputTranscriptionRef.current += message.serverContent.inputTranscription.text;
        }
        if (message.serverContent?.turnComplete) {
            const userInput = currentInputTranscriptionRef.current.trim();
            const modelOutput = currentOutputTranscriptionRef.current.trim();

            if (userInput) {
                setTranscripts(prev => [...prev, { speaker: 'user', text: userInput }]);
            }
            if (modelOutput) {
                 setTranscripts(prev => [...prev, { speaker: 'model', text: modelOutput }]);
            }

            currentInputTranscriptionRef.current = '';
            currentOutputTranscriptionRef.current = '';
        }

        if (message.toolCall?.functionCalls) {
            for (const fc of message.toolCall.functionCalls) {
                let resultMessage = "Action completed.";

                if (fc.name === 'openApplication' && fc.args.applicationName) {
                    const command = getCommandForApp(fc.args.applicationName as string);
                    setWebhookPayload(command); // Update UI to show the raw command sent
                    resultMessage = "OK, I've prepared the command to open the application.";
                    try {
                        await sendToWebhook(webhookUrl, command); // Send only the raw command string
                    } catch (e) {
                        console.error("Failed to send to webhook", e);
                        resultMessage = "I prepared the action, but failed to send it to the webhook.";
                    }
                } else if (fc.name === 'writeEmail' && fc.args.recipient && fc.args.subject && fc.args.body) {
                    const emailPayload = {
                        action: 'writeEmail',
                        recipient: fc.args.recipient as string,
                        subject: fc.args.subject as string,
                        body: fc.args.body as string,
                    };
                    setWebhookPayload(emailPayload); // Update UI to show the full JSON
                    resultMessage = "OK, I've composed the email.";
                    try {
                        await sendToWebhook(webhookUrl, emailPayload); // Send the full email object
                    } catch (e) {
                        console.error("Failed to send to webhook", e);
                        resultMessage = "I prepared the action, but failed to send it to the webhook.";
                    }
                }

                sessionRef.current?.sendToolResponse({
                    functionResponses: { id: fc.id, name: fc.name, response: { result: resultMessage } }
                });
            }
        }
        
        const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
        if (audioData) {
            await playAudio(audioData);
        }
    }, [playAudio, webhookUrl]);

    const stopConversation = useCallback(() => {
        console.log("Stopping conversation...");
        setIsListening(false);
        
        scriptProcessorRef.current?.disconnect();
        scriptProcessorRef.current = null;
        
        mediaStreamRef.current?.getTracks().forEach(track => track.stop());
        mediaStreamRef.current = null;

        inputAudioContextRef.current?.close().catch(console.error);
        inputAudioContextRef.current = null;

        outputAudioContextRef.current?.close().catch(console.error);
        outputAudioContextRef.current = null;
        
        sessionRef.current?.close();
        sessionRef.current = null;
        
        nextAudioStartTimeRef.current = 0;
    }, []);

    const handleToggleConversation = async () => {
        if (isListening) {
            stopConversation();
            return;
        }

        setError(null);
        setIsConnecting(true);

        try {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error("Your browser does not support audio recording.");
            }
            
            inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
            outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
            
            const session = await startConversation({
                onMessage,
                onError: (e) => {
                    console.error("Session error:", e);
                    setError("A session error occurred. Please try again.");
                    stopConversation();
                },
                onClose: () => {
                    console.log("Session closed.");
                    stopConversation();
                }
            }, selectedVoice);
            sessionRef.current = session;

            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaStreamRef.current = stream;

            const source = inputAudioContextRef.current.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;

            scriptProcessor.onaudioprocess = (audioProcessingEvent) => {
                const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
                const pcmBlob = createPcmBlob(inputData);
                if (sessionRef.current) {
                    sessionRef.current.sendRealtimeInput({ media: pcmBlob });
                }
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current.destination);

            setIsListening(true);
        } catch (err) {
            const message = err instanceof Error ? err.message : "An unknown error occurred.";
            console.error("Failed to start conversation:", err);
            setError(`Failed to start: ${message}`);
            stopConversation();
        } finally {
            setIsConnecting(false);
        }
    };
    
    const handleSendTextMessage = async () => {
        const message = chatInput.trim();
        if (!message || isThinking || isListening) return;

        setError(null);
        setIsThinking(true);
        setTranscripts(prev => [...prev, { speaker: 'user', text: message }]);
        setChatInput('');

        try {
            const history: Content[] = transcripts.map(entry => ({
                role: entry.speaker,
                parts: [{ text: entry.text }],
            }));
            
            const responseText = await sendChatMessage(history, message);
            setTranscripts(prev => [...prev, { speaker: 'model', text: responseText }]);

        } catch (err) {
            const message = err instanceof Error ? err.message : "An unknown error occurred.";
            console.error("Failed to send message:", err);
            setError(`Failed to get response: ${message}`);
        } finally {
            setIsThinking(false);
        }
    };

    return (
        <div className="min-h-screen bg-gray-900 text-white flex flex-col p-4 md:p-6 lg:p-8">
            <SettingsModal
                isOpen={isSettingsOpen}
                onClose={() => setIsSettingsOpen(false)}
                webhookUrl={webhookUrl}
                setWebhookUrl={setWebhookUrl}
                selectedVoice={selectedVoice}
                setSelectedVoice={setSelectedVoice}
            />

            <header className="flex justify-between items-center text-center mb-4 max-w-4xl w-full mx-auto">
                 <div className="w-10"></div> {/* Spacer */}
                <div className="flex-1">
                    <h1 className="text-3xl md:text-4xl font-bold text-indigo-400">Gemini Voice Assistant</h1>
                </div>
                <button
                    onClick={() => setIsSettingsOpen(true)}
                    className="p-2 rounded-full hover:bg-gray-700 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-gray-900 focus:ring-indigo-500"
                    aria-label="Open settings"
                    disabled={isListening || isConnecting}
                >
                    <SettingsIcon className="w-6 h-6 text-gray-400" />
                </button>
            </header>
            
            <main className="flex-1 flex flex-col max-w-4xl w-full mx-auto bg-gray-800 rounded-2xl shadow-2xl overflow-hidden">
                <div className="flex-1 flex flex-col p-4 min-h-0">
                    <TranscriptDisplay transcripts={transcripts} />
                    <WebhookDisplay payload={webhookPayload} />
                    {error && <div className="text-red-400 bg-red-900/50 p-3 rounded-lg mt-4 text-center">{error}</div>}
                </div>

                <footer className="p-4 bg-gray-900/50 border-t border-gray-700">
                    <div className="flex items-center gap-4">
                       <div className="flex-1">
                           <form onSubmit={(e) => { e.preventDefault(); handleSendTextMessage(); }}>
                               <div className="relative">
                                   <input
                                       type="text"
                                       value={chatInput}
                                       onChange={(e) => setChatInput(e.target.value)}
                                       placeholder="Type a message..."
                                       disabled={isListening || isConnecting || isThinking}
                                       className="w-full pl-4 pr-12 py-3 bg-gray-700 border border-gray-600 rounded-full shadow-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm disabled:opacity-50"
                                   />
                                    <button
                                        type="submit"
                                        disabled={!chatInput.trim() || isThinking || isListening || isConnecting}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-600 disabled:cursor-not-allowed transition-colors"
                                        aria-label="Send message"
                                    >
                                        {isThinking ? <LoadingSpinner className="w-5 h-5 animate-spin" /> : <SendIcon className="w-5 h-5" />}
                                    </button>
                               </div>
                           </form>
                       </div>

                        <button
                            onClick={handleToggleConversation}
                            disabled={isConnecting || isThinking}
                            className={`relative flex items-center justify-center w-16 h-16 rounded-full transition-all duration-300 ease-in-out focus:outline-none focus:ring-4 focus:ring-indigo-500/50 shrink-0
                            ${isConnecting ? 'bg-gray-600 cursor-not-allowed' : ''}
                            ${isListening ? 'bg-red-600 hover:bg-red-700' : 'bg-indigo-600 hover:bg-indigo-700'}
                            ${isThinking ? 'bg-gray-600 cursor-not-allowed' : ''}
                            `}
                             aria-label={isListening ? "Stop conversation" : "Start conversation"}
                        >
                            {isConnecting ? (
                                <LoadingSpinner className="w-8 h-8 animate-spin" />
                            ) : isListening ? (
                                <StopIcon className="w-8 h-8" />
                            ) : (
                                <MicrophoneIcon className="w-8 h-8" />
                            )}
                            {isListening && <span className="absolute w-full h-full bg-red-500 rounded-full animate-ping opacity-75"></span>}
                        </button>
                    </div>
                </footer>
            </main>
        </div>
    );
}
