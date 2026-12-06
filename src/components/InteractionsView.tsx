import { useEffect, useMemo, useState } from 'react';
import type { InteractionsResponse, InteractionTimelineItem, PersonaId } from '../types/dashboard';

interface InteractionsViewProps {
  data: InteractionsResponse | null;
  loading: boolean;
  onSendMessage: (params: {
    personaId: PersonaId | 'all';
    operatorName: string;
    message: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    results?: Array<{ personaId: PersonaId; personaName: string; replyText: string | null; error?: string }>;
  }>;
  onSaveOperatorName: (name: string) => Promise<{ ok: boolean; error?: string }>;
}

const KIND_LABELS: Record<InteractionTimelineItem['kind'], string> = {
  operator_chat: 'Operator Chat',
  mailbox: 'Sibling Mail',
  reaction_video: 'Reaction Video',
  comment: 'Viewer Comment',
  approval: 'Approval Decision',
  system_event: 'System Event',
};

const PERSONA_NAMES: Record<string, string> = {
  charlotte: 'Charlotte',
  james: 'James',
  milo: 'Milo',
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function InteractionsView({
  data,
  loading,
  onSendMessage,
  onSaveOperatorName,
}: InteractionsViewProps) {
  const [operatorName, setOperatorName] = useState(data?.operatorName || 'Operator');
  const [target, setTarget] = useState<PersonaId | 'all'>('charlotte');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);

  const [kindFilter, setKindFilter] = useState<InteractionTimelineItem['kind'] | 'all'>('all');
  const [personaFilter, setPersonaFilter] = useState<PersonaId | 'all'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [timelineLimit, setTimelineLimit] = useState(12);
  const [chatLimit, setChatLimit] = useState(12);

  useEffect(() => {
    if (data?.operatorName) {
      setOperatorName(data.operatorName);
    }
  }, [data?.operatorName]);

  const sortedDirectMessages = useMemo(() => {
    return [...(data?.operatorMessages ?? [])].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }, [data?.operatorMessages]);

  const visibleDirectMessages = sortedDirectMessages.slice(0, chatLimit);

  const filteredTimeline = useMemo(() => {
    const items = (data?.timeline ?? []).filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (personaFilter !== 'all' && item.personaId !== personaFilter) return false;
      return true;
    });

    return [...items].sort((a, b) => {
      const diff = Date.parse(a.timestamp) - Date.parse(b.timestamp);
      return sortOrder === 'asc' ? diff : -diff;
    });
  }, [data?.timeline, kindFilter, personaFilter, sortOrder]);

  const visibleTimeline = filteredTimeline.slice(0, timelineLimit);

  const handleSaveName = async () => {
    const clean = operatorName.trim();
    if (!clean) {
      setFeedback({ kind: 'error', text: 'Operator name cannot be empty.' });
      return;
    }
    setSavingName(true);
    setFeedback(null);
    try {
      const res = await onSaveOperatorName(clean);
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error || 'Could not update operator name.' });
      } else {
        setFeedback({ kind: 'status', text: `Operator identity set to "${clean}". All minds now see your name.` });
      }
    } finally {
      setSavingName(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMsg = message.trim();
    if (!cleanMsg) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await onSendMessage({
        personaId: target,
        operatorName: operatorName.trim() || 'Operator',
        message: cleanMsg,
      });
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error || 'Failed to send message.' });
      } else {
        setMessage('');
        const failures = (res.results ?? []).filter((r) => r.error);
        if (failures.length > 0) {
          setFeedback({
            kind: 'error',
            text: `Saved your message, but ${failures.map((f) => `${f.personaName} (${f.error})`).join('; ')}`,
          });
        } else {
          setFeedback({
            kind: 'status',
            text: `Message delivered and answered by ${(res.results ?? []).map((r) => r.personaName).join(', ')}.`,
          });
        }
      }
    } finally {
      setSending(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Loading interactions and operator messages...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Operator Identity + Speak Directly */}
      <aside className="lg:col-span-4 space-y-6">
        <section className="bg-slate-900 border border-slate-800 rounded-lg p-5 space-y-4">
          <div>
            <h1 className="text-base font-semibold text-slate-100">Operator Identity</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              They address you by this name in direct chats, approvals, and video scripts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="interactions-operator-name" className="sr-only">
              Operator Name
            </label>
            <input
              id="interactions-operator-name"
              type="text"
              maxLength={50}
              value={operatorName}
              onChange={(e) => setOperatorName(e.target.value)}
              placeholder="Your name..."
              className="flex-1 px-3 py-2 text-sm border border-slate-700 rounded-md bg-slate-950 text-slate-100 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={savingName}
              onClick={handleSaveName}
              className="px-3.5 py-2 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {savingName ? 'Saving...' : 'Set Name'}
            </button>
          </div>
        </section>

        <section className="bg-slate-900 border border-slate-800 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Speak Directly to a Mind</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Messages are stored in SQLite memory and trigger an immediate in-character reply.
            </p>
          </div>

          <form onSubmit={handleSend} className="space-y-3">
            <div>
              <label htmlFor="chat-target" className="block text-xs font-medium text-slate-300 mb-1">
                Recipient
              </label>
              <select
                id="chat-target"
                value={target}
                onChange={(e) => setTarget(e.target.value as PersonaId | 'all')}
                className="w-full px-3 py-2 text-sm border border-slate-700 rounded-md bg-slate-950 text-slate-100 focus:border-slate-500 focus:outline-none"
              >
                <option value="charlotte">Charlotte (Shy Older Sister)</option>
                <option value="james">James (Calm Younger Brother)</option>
                <option value="milo">Milo (Night-Owl Tinkerer)</option>
                <option value="all">All Three Minds</option>
              </select>
            </div>

            <div>
              <label htmlFor="chat-message" className="block text-xs font-medium text-slate-300 mb-1">
                Message as {operatorName.trim() || 'Operator'}
              </label>
              <textarea
                id="chat-message"
                rows={4}
                maxLength={1000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Say hi, ask how they're doing, or give direction..."
                className="w-full px-3 py-2 text-sm border border-slate-700 rounded-md bg-slate-950 text-slate-100 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={sending || !message.trim()}
              className="w-full px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-md hover:bg-white disabled:opacity-50 cursor-pointer"
            >
              {sending ? 'Waiting for reply...' : 'Send Direct Message'}
            </button>
          </form>

          {feedback && (
            <div
              role={feedback.kind === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-md border text-xs ${
                feedback.kind === 'error'
                  ? 'bg-red-950/60 border-red-800/70 text-red-300'
                  : 'bg-emerald-950/60 border-emerald-800/70 text-emerald-300'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </section>

        {/* Recent Direct Thread Summary */}
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Direct Conversation Log</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {sortedDirectMessages.length} msgs
            </span>
          </div>
          <div className="divide-y divide-slate-800 max-h-[300px] overflow-y-auto">
            {sortedDirectMessages.length === 0 ? (
              <p className="p-5 text-xs text-slate-400">No direct messages yet.</p>
            ) : (
              visibleDirectMessages.map((m) => (
                <div key={m.id} className="px-5 py-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {m.senderRole === 'operator'
                        ? `${m.senderName} → ${PERSONA_NAMES[m.personaId] || m.personaId}`
                        : `${PERSONA_NAMES[m.personaId] || m.personaId} → ${data?.operatorName || 'Operator'}`}
                    </span>
                    <span className="font-mono text-slate-500">{formatTime(m.createdAt)}</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed line-clamp-3">{m.message}</p>
                </div>
              ))
            )}
          </div>
          {sortedDirectMessages.length > chatLimit && (
            <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/50">
              <button
                type="button"
                onClick={() => setChatLimit((n) => n + 12)}
                className="text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Show more ({sortedDirectMessages.length - chatLimit} remaining)
              </button>
            </div>
          )}
        </section>
      </aside>

      {/* Right Column: Interactions Feed (Newest First + Truncated) */}
      <section className="lg:col-span-8 bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Interactions Timeline</h2>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Showing {visibleTimeline.length} of {filteredTimeline.length} interactions
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by interaction type"
              value={kindFilter}
              onChange={(e) => {
                setKindFilter(e.target.value as InteractionTimelineItem['kind'] | 'all');
                setTimelineLimit(12);
              }}
              className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-md bg-slate-950 text-slate-200"
            >
              <option value="all">All Types</option>
              <option value="operator_chat">Operator Chats</option>
              <option value="mailbox">Sibling Mail</option>
              <option value="reaction_video">Reaction Videos</option>
              <option value="comment">Viewer Comments</option>
              <option value="approval">Approvals</option>
              <option value="system_event">System Events</option>
            </select>

            <select
              aria-label="Filter by personality"
              value={personaFilter}
              onChange={(e) => {
                setPersonaFilter(e.target.value as PersonaId | 'all');
                setTimelineLimit(12);
              }}
              className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-md bg-slate-950 text-slate-200"
            >
              <option value="all">All Minds</option>
              <option value="charlotte">Charlotte</option>
              <option value="james">James</option>
              <option value="milo">Milo</option>
            </select>

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
              className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer whitespace-nowrap"
            >
              {sortOrder === 'desc' ? 'Newest First' : 'Oldest First'}
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-800 max-h-[680px] overflow-y-auto">
          {filteredTimeline.length === 0 ? (
            <p className="p-8 text-xs text-slate-400">
              No interactions recorded yet.
            </p>
          ) : (
            visibleTimeline.map((item) => (
              <article key={item.id} className="px-6 py-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-100 font-medium">
                    <span className="font-mono text-slate-400">{KIND_LABELS[item.kind]}</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span>
                      {item.actor}
                      {item.target ? ` → ${item.target}` : ''}
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-slate-500">
                    {item.meta ? `${item.meta} · ` : ''}
                    {formatTime(item.timestamp)}
                  </div>
                </div>
                <p className="text-sm font-medium text-slate-100 truncate">{item.title}</p>
                <p className="text-sm text-slate-300 leading-relaxed line-clamp-3">{item.body}</p>
              </article>
            ))
          )}
        </div>

        {filteredTimeline.length > timelineLimit && (
          <div className="px-6 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setTimelineLimit((n) => n + 15)}
              className="text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
            >
              Load more ({filteredTimeline.length - timelineLimit} remaining)
            </button>
            {timelineLimit > 12 && (
              <button
                type="button"
                onClick={() => setTimelineLimit(12)}
                className="text-xs text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                Collapse
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
