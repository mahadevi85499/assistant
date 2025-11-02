
// Fix: Removed `LiveSession` from import as it is not an exported member of `@google/genai`.
import { GoogleGenAI, LiveServerMessage, Modality, FunctionDeclaration, Type, Blob, Content } from '@google/genai';

// --- Audio Utility Functions ---

function encode(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function decode(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

export function createPcmBlob(data: Float32Array): Blob {
  const l = data.length;
  const int16 = new Int16Array(l);
  for (let i = 0; i < l; i++) {
    int16[i] = data[i] * 32768;
  }
  return {
    data: encode(new Uint8Array(int16.buffer)),
    mimeType: 'audio/pcm;rate=16000',
  };
}


// --- Gemini API Service ---

export async function sendToWebhook(url: string, payload: object | string): Promise<Response> {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    // By setting Content-Type to text/plain, we create a "simple" CORS request
    // that doesn't require a preflight (OPTIONS) check. This is more robust
    // and ensures the data is sent directly in a POST request.
    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'text/plain',
        },
        body: body,
    });
}

const openApplicationFunctionDeclaration: FunctionDeclaration = {
    name: 'openApplication',
    parameters: {
      type: Type.OBJECT,
      description: 'Generates a command to open a local application.',
      properties: {
        applicationName: {
          type: Type.STRING,
          description:
            'The name of the application to open, e.g., "Notepad", "Calculator", "File Explorer".',
        },
      },
      required: ['applicationName'],
    },
};

const writeEmailFunctionDeclaration: FunctionDeclaration = {
    name: 'writeEmail',
    parameters: {
      type: Type.OBJECT,
      description: 'Composes an email and prepares it to be sent.',
      properties: {
        recipient: {
          type: Type.STRING,
          description: 'The email address of the recipient.',
        },
        subject: {
          type: Type.STRING,
          description: 'The subject line of the email.',
        },
        body: {
          type: Type.STRING,
          description: 'The main content of the email.',
        },
      },
      required: ['recipient', 'subject', 'body'],
    },
};

export function getCommandForApp(appName: string): string {
    const app = appName.toLowerCase().trim();
    // Per user request, simplify the command syntax to "start <application name>".
    return `start ${app}`;
}

const API_KEY = import.meta.env.VITE_API_KEY as string;

// Fix: Removed explicit return type to allow for type inference, as `LiveSession` is not an exported member.
export async function startConversation(callbacks: {
    onMessage: (message: LiveServerMessage) => void;
    onError: (e: ErrorEvent) => void;
    onClose: (e: CloseEvent) => void;
}, selectedVoice: string) {
  if (!API_KEY) {
      throw new Error("VITE_API_KEY environment variable not set. Please create a .env file.");
  }

  const ai = new GoogleGenAI({ apiKey: API_KEY });

  const session = await ai.live.connect({
      model: 'gemini-2.5-flash-native-audio-preview-09-2025',
      callbacks: {
          onopen: () => console.log('Session opened.'),
          onmessage: callbacks.onMessage,
          onerror: callbacks.onError,
          onclose: callbacks.onClose,
      },
      config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: [openApplicationFunctionDeclaration, writeEmailFunctionDeclaration] }],
          speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } },
          },
          systemInstruction: 'You are a helpful voice assistant. You can have natural conversations. If the user asks to open an application (e.g., Notepad, Calculator), use the `openApplication` tool. If the user asks you to write or send an email, use the `writeEmail` tool to compose it. After using a tool, confirm the action to the user.',
      },
  });

  return session;
}

export async function sendChatMessage(history: Content[], newMessage: string): Promise<string> {
    if (!API_KEY) {
        throw new Error("VITE_API_KEY environment variable not set. Please create a .env file.");
    }
    const ai = new GoogleGenAI({ apiKey: API_KEY });
    const chat = ai.chats.create({ model: 'gemini-2.5-pro', history });
    const result = await chat.sendMessage({ message: newMessage });
    return result.text;
}
