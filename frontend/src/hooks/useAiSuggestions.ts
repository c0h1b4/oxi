"use client";

import { useMutation } from "@tanstack/react-query";
import { apiPost } from "@/lib/api";

export interface AiSuggestion {
  label: string;
  text: string;
}

interface ReplySuggestionsParams {
  originalText: string;
  subject: string;
  sender: string;
  instruction?: string;
  /** Target language code ("auto", "en", "ro", "zh", "fr", "de", "es", "it"). */
  language?: string;
  /** Full name of the account holder, appended as a separate last line. */
  senderName?: string;
}

interface ReplySuggestionsResponse {
  suggestions: AiSuggestion[];
}

/** Generates AI reply suggestions for the email being replied to / forwarded. */
export function useReplySuggestions() {
  return useMutation({
    mutationFn: (params: ReplySuggestionsParams) =>
      apiPost<ReplySuggestionsResponse>("/ai/reply-suggestions", {
        original_text: params.originalText,
        subject: params.subject,
        sender: params.sender,
        instruction: params.instruction ?? "",
        language: params.language ?? "auto",
        sender_name: params.senderName ?? "",
      }),
  });
}