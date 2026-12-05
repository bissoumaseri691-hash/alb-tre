import { relations } from "drizzle-orm";
import {
  agentRuns,
  approvals,
  contacts,
  jobs,
  leadEvents,
  leads,
  messages,
  quotes,
  users,
} from "./schema";

export const contactsRelations = relations(contacts, ({ many }) => ({
  leads: many(leads),
  messages: many(messages),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  contact: one(contacts, { fields: [leads.contactId], references: [contacts.id] }),
  assignee: one(users, { fields: [leads.assignedTo], references: [users.id] }),
  events: many(leadEvents),
  messages: many(messages),
  quotes: many(quotes),
  jobs: many(jobs),
  approvals: many(approvals),
  agentRuns: many(agentRuns),
}));

export const leadEventsRelations = relations(leadEvents, ({ one }) => ({
  lead: one(leads, { fields: [leadEvents.leadId], references: [leads.id] }),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  lead: one(leads, { fields: [messages.leadId], references: [leads.id] }),
  contact: one(contacts, { fields: [messages.contactId], references: [contacts.id] }),
  approval: one(approvals, { fields: [messages.approvalId], references: [approvals.id] }),
}));

export const quotesRelations = relations(quotes, ({ one }) => ({
  lead: one(leads, { fields: [quotes.leadId], references: [leads.id] }),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  lead: one(leads, { fields: [jobs.leadId], references: [leads.id] }),
  quote: one(quotes, { fields: [jobs.quoteId], references: [quotes.id] }),
}));

export const approvalsRelations = relations(approvals, ({ one }) => ({
  lead: one(leads, { fields: [approvals.leadId], references: [leads.id] }),
}));

export const agentRunsRelations = relations(agentRuns, ({ one }) => ({
  lead: one(leads, { fields: [agentRuns.leadId], references: [leads.id] }),
}));
