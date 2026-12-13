import { MAILPIT_URL } from './env';

interface MailpitSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
  Created: string;
}

export interface MailpitMessage {
  ID: string;
  Subject: string;
  From: { Name: string; Address: string };
  To: { Name: string; Address: string }[];
  Text: string;
  HTML: string;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${MAILPIT_URL}${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path} -> ${response.status}`);
  return (await response.json()) as T;
}

/** Messages addressed to `email`, newest first. */
export async function messagesTo(email: string): Promise<MailpitSummary[]> {
  const query = encodeURIComponent(`to:"${email}"`);
  const result = await getJson<{ messages: MailpitSummary[] }>(
    `/api/v1/search?query=${query}&limit=50`,
  );
  return result.messages.filter((message) =>
    message.To.some((to) => to.Address.toLowerCase() === email.toLowerCase()),
  );
}

export async function readMessage(id: string): Promise<MailpitMessage> {
  return getJson<MailpitMessage>(`/api/v1/message/${id}`);
}

/** Waits for the `count`-th message to `email` (the send is not awaited by the API). */
export async function waitForMessage(
  email: string,
  count = 1,
  timeoutMs = 15_000,
): Promise<MailpitMessage> {
  const startedAt = Date.now();
  for (;;) {
    const messages = await messagesTo(email);
    if (messages.length >= count) {
      const newest = messages[0];
      if (newest) return readMessage(newest.ID);
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`No message #${count} for ${email} in Mailpit after ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The reset link of a recovery message, taken from its plain-text part. */
export function resetLinkOf(message: MailpitMessage): URL {
  const match = /https?:\/\/\S+\/restablecer\/\?code=[^\s"<]+/.exec(message.Text);
  if (!match) throw new Error(`No reset link in the message text:\n${message.Text}`);
  return new URL(match[0]);
}
