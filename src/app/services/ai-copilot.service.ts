import { Injectable } from '@angular/core';
import {
  HttpClient,
  HttpErrorResponse,
  HttpHeaders,
} from '@angular/common/http';

import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';

/**
 * Talks to Spring Boot, never to the agent service and never to the MCP server.
 *
 * Change API_BASE to your environment value. If you already have an
 * environment.backendBaseUrl, import it instead of hardcoding.
 */
const API_BASE = 'http://localhost:8080';

/** The confirmation card. Nothing has been carried out when you receive this. */
export interface AgentAction {
  kind: string;
  tool: string;
  summary: string;
  fields: { [key: string]: any };
  warnings?: string[];
  confirmToken: string;
  expiresInSeconds?: number;
  assistantText?: string;
}

export interface AgentChatResponse {
  kind: 'answer' | 'confirm_action' | 'refusal';
  text: string;
  action?: AgentAction | null;
  toolsUsed?: Array<{ name: string; args: any; ok: boolean }>;
  turnId?: string;
}

export interface ConfirmResponse {
  ok: boolean;
  text: string;
  result?: { [key: string]: any };
}

/** One earlier turn, in the agent's own vocabulary. */
export interface ChatTurn {
  role: 'rm' | 'assistant';
  content: string;
}

export interface ChatRequest {
  message: string;
  sessionId: string;
  rmId?: string;
  clientId?: string;
  history?: ChatTurn[];
}

@Injectable({ providedIn: 'root' })
export class AiCopilotService {

  constructor(private http: HttpClient) {}

  chat(request: ChatRequest): Observable<AgentChatResponse> {
    return this.http
      .post<AgentChatResponse>(`${API_BASE}/api/agent/chat`, request, {
        headers: this.headers(),
      })
      .pipe(catchError(this.handle('chat')));
  }

  /**
   * Only the token travels. The details of the action are held by the agent
   * service, so a tampered browser cannot change the client, the date or the
   * percentage between the card being shown and the action being taken.
   */
  confirm(
    confirmToken: string,
    sessionId: string,
    rmId?: string
  ): Observable<ConfirmResponse> {
    return this.http
      .post<ConfirmResponse>(
        `${API_BASE}/api/agent/confirm`,
        { confirmToken, sessionId, rmId },
        { headers: this.headers() }
      )
      .pipe(catchError(this.handle('confirm')));
  }

  private headers(): HttpHeaders {
    let headers = new HttpHeaders({ 'Content-Type': 'application/json' });

    // When your login lands a token in storage, send it: the agent prefers the
    // Authorization header over the rmId body field.
    const token = localStorage.getItem('access_token');

    if (token) {
      headers = headers.set('Authorization', `Bearer ${token}`);
    }

    return headers;
  }

  private handle(op: string) {
    return (error: HttpErrorResponse) => {
      // 404 on confirm is normal and expected: unknown, expired, already used,
      // or someone else's card. All four look the same on purpose.
      const detail =
        error.status === 404
          ? 'That confirmation is no longer valid. Ask again if you still want it.'
          : error.error?.error || error.error?.detail || error.message;

      console.warn(`[copilot] ${op} failed`, error.status, detail);

      return throwError(
        () =>
          new Error(
            typeof detail === 'string' ? detail : `HTTP ${error.status}`
          )
      );
    };
  }
}
