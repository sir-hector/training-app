/**
 * Plain, short notification bodies: a heading, a sentence or two, one link,
 * and the app name. Builds the HTML and text versions from the same parts so
 * they never drift apart. Every value is treated as untrusted text.
 */
import { APP_NAME } from "@/components/brand/logo";

export type MessageParts = {
  subject: string;
  paragraphs: string[];
  link: { label: string; url: string };
};

export type Message = { subject: string; html: string; text: string };

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

const MAX_NAME_LENGTH = 80;

/**
 * A user-supplied name, safe to put in a subject or a sentence: whitespace
 * (line breaks included) collapsed to single spaces, and capped in length so
 * nobody can turn their name into a paragraph of someone else's email.
 */
export function cleanName(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > MAX_NAME_LENGTH ? `${flat.slice(0, MAX_NAME_LENGTH - 1)}…` : flat;
}

export function buildMessage({ subject, paragraphs, link }: MessageParts): Message {
  const url = new URL(link.url).toString();
  const html = [
    "<!DOCTYPE html>",
    '<html><body style="font-family: sans-serif; line-height: 1.5; color: #111;">',
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p><a href="${escapeHtml(url)}">${escapeHtml(link.label)}</a></p>`,
    `<p style="color: #666; font-size: 12px;">${escapeHtml(APP_NAME)}</p>`,
    "</body></html>",
  ].join("\n");
  const text = [...paragraphs, `${link.label}: ${url}`, `— ${APP_NAME}`].join("\n\n");
  return { subject: subject.replace(/\s+/g, " ").trim(), html, text };
}
