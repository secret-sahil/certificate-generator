export type EmailAttachment = {
  filename: string;
  contentType?: string;
} & ({ path: string } | { content: Buffer });

export interface EmailProvider {
  send(options: {
    to: string;
    subject: string;
    react: React.ReactNode;
    attachments?: EmailAttachment[];
  }): Promise<void>;
}
