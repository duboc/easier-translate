import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChatMessage, LiveModelChoice, TargetLang, TranslationResult } from '../types';
import { useConversation } from '../hooks/useConversation';

interface ConversationPanelProps {
  result: TranslationResult;
  liveModel: LiveModelChoice | null;
  targetLang: TargetLang;
  onClose: () => void;
}

const LANG_NAMES: Record<TargetLang, string> = { pt: 'Portuguese', en: 'English' };

const SUGGESTIONS: Record<TargetLang, string[]> = {
  pt: [
    'Explique a gramática',
    'Como se pronuncia?',
    'Ensine palavra por palavra',
    'Monte um diálogo para eu praticar',
  ],
  en: [
    'Explain the grammar',
    'How do I pronounce this?',
    'Teach me word by word',
    'Build a dialogue to practice',
  ],
};

function describeResult(r: TranslationResult): string {
  const lines: string[] = [];
  if (r.title) lines.push(`Title: ${r.title}`);
  lines.push(`Type: ${r.format}`);
  switch (r.format) {
    case 'text':
      lines.push(`Translation: ${r.text}`);
      break;
    case 'list':
      lines.push('Items:');
      r.items.forEach((i) => lines.push(`- ${i.translation}${i.original ? ` (JP: ${i.original})` : ''}`));
      break;
    case 'keyvalue':
      r.pairs.forEach((p) => lines.push(`- ${p.key}: ${p.value}`));
      break;
    case 'table':
      lines.push(`Columns: ${r.table.headers.join(' | ')}`);
      r.table.rows.forEach((row) => lines.push(`- ${row.join(' | ')}`));
      break;
  }
  if (r.notes) lines.push(`Notes: ${r.notes}`);
  return lines.join('\n');
}

function buildSystemInstruction(r: TranslationResult, targetLang: TargetLang): string {
  const name = LANG_NAMES[targetLang];
  return `You are a warm, encouraging Japanese language tutor. Reply ONLY in ${name}. The user photographed some Japanese text and translated it; here is what was captured:

${describeResult(r)}

Your goal is to help them LEARN Japanese from this real-world example:
- Explain what it means and its nuance and politeness level (register).
- Break it down word by word with readings in romaji (and kana when helpful).
- Point out the useful grammar patterns and vocabulary.
- When useful, build a short, practical dialogue in Japanese they could actually use in this situation — give each line in Japanese, then romaji, then ${name} — and invite them to practice it with you, correcting them gently.
Keep responses short and conversational, as if speaking aloud. Always answer in ${name} (Japanese examples excepted), and stay encouraging.`;
}

export const ConversationPanel: React.FC<ConversationPanelProps> = ({ result, liveModel, targetLang, onClose }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);
  const startedRef = useRef(false);

  const { isConnected, isSpeaking, isMuted, error, connect, disconnect, toggleMute, sendText, stopSpeaking, setOnTranscript } =
    useConversation();

  const nextId = () => `m${idRef.current++}`;

  // Merge streaming transcripts into the last same-role message; otherwise append.
  const addExternal = useCallback((text: string, role: 'user' | 'model', isFinal: boolean) => {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && last.streaming) {
        return [...prev.slice(0, -1), { ...last, text, streaming: !isFinal }];
      }
      return [...prev, { id: nextId(), role, text, streaming: !isFinal }];
    });
  }, []);

  useEffect(() => {
    setOnTranscript((text, isUser, isFinal) => addExternal(text, isUser ? 'user' : 'model', isFinal));
  }, [setOnTranscript, addExternal]);

  // Connect once on open; disconnect on close/unmount.
  useEffect(() => {
    if (startedRef.current || !liveModel) return;
    startedRef.current = true;
    connect(buildSystemInstruction(result, targetLang), liveModel);
    return () => disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  const send = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, { id: nextId(), role: 'user', text: trimmed }]);
    sendText(trimmed);
    setInputValue('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendText]);

  return (
    <div className="absolute inset-0 z-[70] flex flex-col bg-[var(--bg)] animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 pt-safe bg-[var(--surface)] border-b border-white/[0.08] shrink-0">
        <button onClick={onClose} aria-label="Back" className="p-2 -ml-2 rounded-full text-secondary hover:text-[var(--text)] transition-colors">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
        </button>
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-success animate-pulse' : 'bg-secondary'}`} />
          <span className="text-xs font-mono text-secondary uppercase tracking-wider">
            {isConnected ? 'Live · ask about this' : 'Connecting…'}
          </span>
        </div>
        {isSpeaking ? (
          <button onClick={stopSpeaking} className="px-3 py-1.5 text-xs font-mono text-secondary border border-white/[0.1] rounded-full hover:text-primary transition-colors">
            Stop
          </button>
        ) : (
          <div className="w-12" />
        )}
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 no-scrollbar">
        {error && (
          <div className="text-center text-error text-sm py-4">{error}</div>
        )}
        {messages.length === 0 && !error && (
          <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-4 text-secondary">
            <div className="w-14 h-14 rounded-full border border-primary/30 flex items-center justify-center">
              <svg className="w-6 h-6 text-primary/60" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
            </div>
            <p className="text-sm text-[var(--text)]">Ask anything about the text you captured.</p>
            <p className="text-xs text-secondary/60">Tap the mic to talk, or type below.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed
                ${m.role === 'user'
                  ? 'bg-primary/15 text-primary border border-primary/10 rounded-tr-sm'
                  : 'bg-[var(--surface)] text-[var(--text)]/90 border border-white/[0.08] rounded-tl-sm'}`}
            >
              {m.text || '…'}
            </div>
          </div>
        ))}
      </div>

      {/* Suggestions */}
      <div className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar bg-[var(--surface)] border-t border-white/[0.06] shrink-0">
        {SUGGESTIONS[targetLang].map((s) => (
          <button
            key={s}
            onClick={() => send(s)}
            className="px-3 py-1.5 rounded-full text-xs whitespace-nowrap bg-[var(--surface-variant)] text-secondary border border-white/[0.06] hover:text-primary hover:border-primary/20 transition-all active:scale-95"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Input */}
      <div className="p-4 pb-safe bg-[var(--surface)] shrink-0 flex items-center gap-2">
        <button
          onClick={toggleMute}
          disabled={!isConnected}
          aria-label={isMuted ? 'Unmute mic' : 'Mute mic'}
          className={`w-11 h-11 rounded-full flex items-center justify-center transition-all shrink-0 disabled:opacity-30
            ${!isMuted ? 'bg-error/15 text-error ring-1 ring-error/30' : 'bg-[var(--surface-variant)] text-secondary hover:text-primary'}`}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            {isMuted && <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3l18 18" />}
          </svg>
        </button>

        <input
          type="text"
          enterKeyHint="send"
          autoComplete="off"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') send(inputValue); }}
          placeholder={!isMuted ? 'Listening… or type' : 'Type a question'}
          className="flex-1 bg-[var(--surface-variant)] border border-white/[0.08] rounded-full px-4 py-3 text-base text-[var(--text)] placeholder-secondary/40 focus:outline-none focus:border-primary/40 transition-colors"
        />

        <button
          onClick={() => send(inputValue)}
          disabled={!inputValue.trim()}
          aria-label="Send"
          className="w-11 h-11 rounded-full bg-primary flex items-center justify-center text-onPrimary disabled:opacity-30 disabled:bg-[var(--surface-variant)] disabled:text-secondary/40 transition-all shrink-0"
        >
          <svg className="w-5 h-5 ml-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14M12 5l7 7-7 7" /></svg>
        </button>
      </div>
    </div>
  );
};
