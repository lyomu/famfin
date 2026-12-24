export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
export type TicketStatus = 'open' | 'awaiting_customer' | 'resolved';
export type TicketCategory = 'account' | 'billing' | 'transactions' | 'household' | 'other';
export interface TicketSummary {
  id: string;
  subject: string;
  category: TicketCategory | null;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
}
export interface SupportMessage {
  id: string;
  body: string;
  authorKind: 'customer' | 'founder';
  createdAt: string;
}
export interface TicketThread {
  id: string;
  subject: string;
  category: TicketCategory | null;
  status: TicketStatus;
  messages: Page<SupportMessage>;
}
export interface Announcement {
  id: string;
  title: string;
  body: string;
  emailEnabled: boolean;
  version: number;
  status: 'draft' | 'published' | 'canceled' | 'archived';
  startsAt: string;
  expiresAt: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}
export interface AnnouncementPreview {
  announcement: Announcement;
  recipientCount: number;
  previewToken: string;
  emailAvailable: boolean;
}
export type Notice = Pick<Announcement, 'id' | 'title' | 'body' | 'startsAt' | 'expiresAt'>;
