'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowUp,
  Building2,
  Loader2,
  RotateCcw,
  Square,
} from 'lucide-react';
import { Renderer, type ActionEvent, type OpenUIError } from '@openuidev/react-lang';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { realEstateLibrary } from '@/lib/openui/real-estate-library';
import { stripOpenUiFences } from '@/lib/openui/real-estate-schema';

const STARTER_PROMPTS = [
  'Compare our 3BHK properties by price and ₹/sq.ft',
  'Show hot leads and draft Hinglish WhatsApp follow-ups',
  'Recommend the best properties in Civil Township or Chhend Colony under ₹90L',
] as const;

interface CopilotTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  error?: string | null;
}

interface BrokerCopilotDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BrokerCopilotDrawer({
  open,
  onOpenChange,
}: BrokerCopilotDrawerProps) {
  const router = useRouter();
  const [turns, setTurns] = useState<CopilotTurn[]>([]);
  const [input, setInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const submitPrompt = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt || isGenerating) return;

      const userTurnId = `user-${Date.now()}`;
      const assistantTurnId = `asst-${Date.now() + 1}`;

      const historyPayload = turns
        .filter((t) => !t.error && t.content.trim().length > 0)
        .slice(-6)
        .map((t) => ({ role: t.role, content: t.content }));

      setInput('');
      setParseWarnings(null);
      setIsGenerating(true);
      setTurns((prev) => [
        ...prev,
        { id: userTurnId, role: 'user', content: prompt },
        {
          id: assistantTurnId,
          role: 'assistant',
          content: '',
          isStreaming: true,
        },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch('/api/copilot/openui', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            history: historyPayload,
          }),
          signal: controller.signal,
        });

        const contentType = res.headers.get('content-type') ?? '';
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          const msg =
            errData?.error ?? `Copilot request failed (${res.status})`;
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? { ...t, isStreaming: false, error: msg }
                : t,
            ),
          );
          return;
        }

        if (contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let accumulated = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line || !line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const parsed = JSON.parse(payload) as { delta?: string };
                if (typeof parsed.delta === 'string') {
                  accumulated += parsed.delta;
                  const snapshot = accumulated;
                  setTurns((prev) =>
                    prev.map((t) =>
                      t.id === assistantTurnId ? { ...t, content: snapshot } : t,
                    ),
                  );
                }
              } catch {
                // Skip malformed SSE keepalive frames.
              }
            }
          }

          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? {
                    ...t,
                    isStreaming: false,
                    error: accumulated.trim()
                      ? null
                      : 'Copilot returned an empty response.',
                  }
                : t,
            ),
          );
          return;
        }

        const data = (await res.json().catch(() => null)) as {
          openui?: string;
        } | null;
        const openui = data?.openui ?? '';
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  content: openui,
                  isStreaming: false,
                  error: openui.trim()
                    ? null
                    : 'Copilot returned an empty response.',
                }
              : t,
          ),
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId ? { ...t, isStreaming: false } : t,
            ),
          );
          return;
        }
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  isStreaming: false,
                  error: 'Network error communicating with Broker Copilot.',
                }
              : t,
          ),
        );
      } finally {
        abortRef.current = null;
        setIsGenerating(false);
      }
    },
    [isGenerating, turns],
  );

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setTurns([]);
    setParseWarnings(null);
  };

  const handleOpenUiAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === 'propose_visit') {
        const title = String(event.params?.title ?? 'this property');
        const catalogId = event.params?.catalogId
          ? String(event.params.catalogId)
          : null;
        const locality = event.params?.locality
          ? String(event.params.locality)
          : '';
        const pincode = event.params?.pincode
          ? String(event.params.pincode)
          : '';
        const details = [
          catalogId ? `catalogId=${catalogId}` : null,
          locality ? `locality=${locality}` : null,
          pincode ? `pincode=${pincode}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        void submitPrompt(
          `Create a SiteVisitProposal for "${title}"${details ? ` (${details})` : ''} using our next available slot.`,
        );
        return;
      }

      if (event.type === 'visit_booked') {
        const title = String(event.params?.propertyTitle ?? 'property');
        toast.success(`Site visit booked for ${title}`);
        return;
      }

      if (event.type === 'copy_followup') {
        const buyer = String(event.params?.buyerName ?? 'buyer');
        toast.success(`Follow-up copied for ${buyer}`);
        return;
      }

      if (
        event.type === 'open_url' &&
        typeof event.params?.url === 'string' &&
        event.params.url.startsWith('/')
      ) {
        onOpenChange(false);
        router.push(event.params.url);
      }
    },
    [onOpenChange, router, submitPrompt],
  );

  const handleRendererError = useCallback((errors: OpenUIError[]) => {
    const fatal = errors.filter((e) => e.severity !== 'warning');
    if (fatal.length > 0) {
      setParseWarnings(fatal[0]?.message ?? null);
    } else {
      setParseWarnings(null);
    }
  }, []);

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    void submitPrompt(input);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex flex-col gap-0 bg-background p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
      >
        <SheetHeader className="flex-row items-start justify-between gap-3 border-b border-border bg-card px-4 py-3.5 pr-12 sm:px-6 sm:py-4 sm:pr-12">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              Atelier Intelligence · OpenUI
            </p>
            <SheetTitle className="mt-0.5 font-display text-2xl font-normal text-foreground">
              Broker Copilot
            </SheetTitle>
            <SheetDescription className="text-xs">
              Grounded in your live property inventory, site visits, and buyer
              conversations.
            </SheetDescription>
          </div>
          {turns.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={handleClear}
              className="mt-1 shrink-0 text-muted-foreground"
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              Clear
            </Button>
          ) : null}
        </SheetHeader>

        {/* Scrollable Thread */}
        <div ref={scrollRef} className="flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {turns.length === 0 ? (
            <div className="space-y-5 py-4">
              <div className="rounded-xl border border-border bg-card p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                    <Building2 className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-normal text-foreground">
                      Ask about inventory, hot buyers, or visit scheduling
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Copilot renders live comparison tables, buyer scorecards,
                      Hinglish WhatsApp drafts, and one-click site visit
                      proposals directly from your brokerage database.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Starter Prompts
                </p>
                <div className="grid gap-2">
                  {STARTER_PROMPTS.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => void submitPrompt(promptText)}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-xs font-medium text-foreground transition-colors hover:border-primary/35 hover:bg-primary-soft/40"
                    >
                      <span>{promptText}</span>
                      <ArrowUp className="h-3.5 w-3.5 shrink-0 rotate-45 text-primary" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            turns.map((turn) => {
              if (turn.role === 'user') {
                return (
                  <div key={turn.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-xl border border-primary/20 bg-primary-soft px-4 py-2.5 text-xs font-medium text-foreground">
                      {turn.content}
                    </div>
                  </div>
                );
              }

              const cleanedOpenUi = stripOpenUiFences(turn.content);

              return (
                <div key={turn.id} className="space-y-2">
                  {turn.error ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-destructive">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <p>{turn.error}</p>
                    </div>
                  ) : cleanedOpenUi ? (
                    <div className="space-y-2">
                      <Renderer
                        response={cleanedOpenUi}
                        library={realEstateLibrary}
                        isStreaming={Boolean(turn.isStreaming)}
                        onAction={handleOpenUiAction}
                        onError={handleRendererError}
                      />
                      {turn.isStreaming ? (
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin text-primary" />
                          <span>Drafting live OpenUI view...</span>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      <span>Reviewing inventory &amp; active leads...</span>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {parseWarnings && !isGenerating ? (
            <p className="text-[11px] text-muted-foreground">
              Renderer note: {parseWarnings}
            </p>
          ) : null}
        </div>

        {/* Bottom Composer */}
        <form
          onSubmit={handleSubmitForm}
          className="border-t border-border bg-card px-5 py-4"
        >
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitPrompt(input);
                }
              }}
              placeholder="Compare 3BHKs, check hot buyers, or propose a site visit..."
              aria-label="Ask Broker Copilot"
              className="min-h-[56px] resize-none bg-background text-xs"
            />
            {isGenerating ? (
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                onClick={handleStop}
                aria-label="Stop generation"
                className="shrink-0"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-lg"
                disabled={!input.trim()}
                aria-label="Send prompt to Broker Copilot"
                className="shrink-0"
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
