import { CommonModule } from '@angular/common';
import {
  AfterViewChecked,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnInit,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AgentAction,
  AiCopilotService,
  ConfirmResponse,
} from '../../services/ai-copilot.service';

const SESSION_KEY = 'rm-copilot:session';
const TRANSCRIPT_KEY = 'rm-copilot:transcript';
const MAX_SENT = 6; // turns handed to the agent, not turns shown

/**
 * One message in the transcript. `action` is present only when the copilot is
 * asking the RM to confirm a write; nothing has happened yet in that case.
 */
interface Message {
  role: 'user' | 'ai';
  text: string;
  greeting?: boolean; // UI copy, not something the model said
  kind?: 'answer' | 'confirm_action' | 'refusal' | 'done' | 'error';
  action?: AgentAction;
  actionState?: 'pending' | 'working' | 'done' | 'cancelled' | 'failed';
  outcome?: string;
  details?: string[];
}

@Component({
  selector: 'app-ai-copilot',
  templateUrl: './ai-copilot.component.html',
  styleUrls: ['./ai-copilot.component.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule],
})
export class AiCopilotComponent implements AfterViewChecked, OnInit, OnChanges {

  isOpen = false;
  inputText = '';
  isTyping = false;

  @Input() clientName = 'Client Name';
  @Input() clientCode = '';
  @Input() rmId = 'RM-1001';

  sessionId = this.loadSessionId();

  messages: Message[] = [
    {
      role: 'ai',
      greeting: true,
      text: 'Meeting brief ready. Ask me anything about the portfolio, or ask me to book a meeting or change a target bandwidth.',
      kind: 'answer',
    },
  ];

  suggestions: string[] = [
    'Why this recommendation?',
    'Book a review next Friday at 10:30 in the Chennai office',
    'What if client wants more cash?',
    'What risks should I flag?',
  ];

  @ViewChild('chatContainer') chatContainer!: ElementRef;

  constructor(
    private copilot: AiCopilotService,
    private cdr: ChangeDetectorRef
  ) {}

  openCopilot() {
    this.isOpen = true;
  }

  closeCopilot() {
    this.isOpen = false;
  }

  sendMessage(text?: string) {
    const message = (text ?? this.inputText).trim();
    if (!message) return;

    // Read the history before appending, or the model is told the current
    // question twice: once as a turn and once as the message.
    const history = this.historyForAgent();

    this.messages = [...this.messages, { role: 'user', text: message }];
    this.persist();
    this.inputText = '';
    this.isTyping = true;

    console.log('clientCode=', this.clientCode);

    this.copilot
      .chat({
        message,
        sessionId: this.sessionId,
        rmId: this.rmId,
        clientId: this.clientCode || undefined,
        history,
      })
      .subscribe({
        next: (res) => {
          this.isTyping = false;

          if (res.kind === 'confirm_action' && res.action) {
            const added: Message[] = [];

            if (res.text) {
              added.push({
                role: 'ai',
                text: res.text,
                kind: 'answer',
              });
            }

            added.push({
              role: 'ai',
              text: res.action.summary,
              kind: 'confirm_action',
              action: res.action,
              actionState: 'pending',
            });

            this.messages = [...this.messages, ...added];
            this.refresh();
            return;
          }

          this.messages = [
            ...this.messages,
            {
              role: 'ai',
              text: res.text || '(empty answer)',
              kind: res.kind === 'refusal' ? 'refusal' : 'answer',
            },
          ];

          this.refresh();
        },

        error: (err: Error) => {
          this.isTyping = false;

          this.messages = [
            ...this.messages,
            {
              role: 'ai',
              text: err.message || 'The copilot is not reachable.',
              kind: 'error',
            },
          ];

          this.refresh();
        },
      });
  }

  /** The RM pressed Confirm. This is the only path that executes a write. */
  confirmAction(msg: Message) {
    if (!msg.action || msg.actionState !== 'pending') return;

    const working: Message = {
      ...msg,
      actionState: 'working',
      outcome: undefined,
      details: [],
    };

    this.replace(msg, working);

    this.copilot
      .confirm(msg.action.confirmToken, this.sessionId, this.rmId)
      .subscribe({
        next: (res) => {
          console.log('[copilot] confirm response', JSON.stringify(res));

          this.replace(working, {
            ...working,
            actionState: res?.ok ? 'done' : 'failed',
            outcome: res?.text || (res?.ok ? 'Done.' : 'The action did not complete.'),
            details: this.detailsOf(res),
          });

          this.refresh();
        },

        error: (err: Error) => {
          console.error('[copilot] confirm failed', err);

          this.replace(working, {
            ...working,
            actionState: 'failed',
            outcome: err?.message || 'The server did not answer.',
          });

          this.refresh();
        },

        complete: () => {
          // A card must never stay on "Working...": the write may already exist.
          const current = this.messages.find((m) => m === working);

          if (current && current.actionState === 'working') {
            this.replace(current, {
              ...current,
              actionState: 'failed',
              outcome: 'No answer from the server. Check the meetings list before retrying.',
            });

            this.refresh();
          }
        },
      });
  }

  cancelAction(msg: Message) {
    if (msg.actionState !== 'pending') return;

    this.replace(msg, {
      ...msg,
      actionState: 'cancelled',
      outcome: 'Cancelled. Nothing was changed.',
    });

    this.refresh();
  }

  trackByIndex(index: number): number {
    return index;
  }

  /** "meeting_location" reads as "meeting location" in the card. */
  label(key: string): string {
    return key.replace(/\_/g, ' ');
  }

  ngAfterViewChecked() {
    this.scrollToBottom();
  }

  // ------------------------------------------------------------- internals

  ngOnInit(): void {
    const restored = this.restoreTranscript();

    if (restored.length) {
      this.messages = restored;
    }
  }

  /** A different client is a different conversation. */
  ngOnChanges(changes: SimpleChanges): void {
    if (changes['clientCode'] && !changes['clientCode'].firstChange) {
      this.resetConversation();
    }
  }

  private loadSessionId(): string {
    let id = sessionStorage.getItem(SESSION_KEY);

    if (!id) {
      id = 's-' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(SESSION_KEY, id);
    }

    return id;
  }

  private persist(): void {
    try {
      sessionStorage.setItem(TRANSCRIPT_KEY, JSON.stringify(this.messages));
    } catch {
      // Blocked or full storage must not break the chat.
    }
  }

  private restoreTranscript(): Message[] {
    try {
      const raw = sessionStorage.getItem(TRANSCRIPT_KEY);

      if (!raw) return [];

      const saved: Message[] = JSON.parse(raw);

      // A card restored after a refresh can no longer be confirmed: its token
      // expired server side. A live Confirm button on it invites a click that
      // can only fail, so it comes back cancelled.
      return saved.map((m) =>
        m.actionState === 'pending' || m.actionState === 'working'
          ? {
            ...m,
            actionState: 'cancelled' as const,
            outcome: 'Expired while the panel was closed. Ask again if you still want it.',
          }
          : m
      );
    } catch {
      return [];
    }
  }

  private resetConversation(): void {
    sessionStorage.removeItem(TRANSCRIPT_KEY);
    sessionStorage.removeItem(SESSION_KEY);

    this.sessionId = this.loadSessionId();

    this.messages = [
      {
        role: 'ai',
        greeting: true,
        text: 'Meeting brief ready. Ask me anything about the portfolio, or ask me to book a meeting or change a target bandwidth.',
        kind: 'answer',
      },
    ];

    this.persist();
  }

  /** The last few real turns, in the agent's vocabulary, before the new one. */
  private historyForAgent(): Array<{ role: 'rm' | 'assistant'; content: string }> {
    return this.messages
      .filter(
        (m) =>
          !m.greeting &&
          (m.kind === undefined || m.kind === 'answer' || m.kind === 'refusal')
      )
      .map((m) => ({
        role: (m.role === 'user' ? 'rm' : 'assistant') as 'rm' | 'assistant',
        content: m.text,
      }))
      .slice(-MAX_SENT);
  }

  /**
   * Swap one message for a new object.
   *
   * Mutating a field inside an object that a parent OnPush component is not
   * checking leaves the card spinning forever, which is what happened with the
   * confirm result arriving seconds after the click cycle had finished.
   */
  private replace(oldMsg: Message, newMsg: Message) {
    this.messages = this.messages.map((m) => (m === oldMsg ? newMsg : m));
  }

  /** Redraw this component even when an OnPush ancestor skipped it. */
  private refresh() {
    this.persist();

    try {
      this.cdr.detectChanges();
    } catch {
      // A cycle is already running; mark and let Angular finish it.
      this.cdr.markForCheck();
    }
  }

  private detailsOf(res: ConfirmResponse | null | undefined): string[] {
    const result = res?.result || {};
    const details: string[] = [];

    if (result['summary']) {
      details.push(result['summary']);
    }

    if (result['join_link']) {
      details.push('Join link: ' + result['join_link']);
    }

    const changes = result['changes'];

    if (changes) {
      Object.keys(changes).forEach((key) => {
        const change = changes[key];
        const previous = change?.['was'];
        const current = change?.['now'];
        const was = previous ? `${previous['min']}-${previous['max']}` : 'none';

        if (current) {
          details.push(`${key}: was ${was}, now ${current['min']}-${current['max']}`);
        }
      });
    }

    return details;
  }

  private scrollToBottom() {
    try {
      this.chatContainer.nativeElement.scrollTop =
        this.chatContainer.nativeElement.scrollHeight;
    } catch (err) {}
  }
}
