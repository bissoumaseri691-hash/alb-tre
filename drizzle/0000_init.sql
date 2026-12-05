CREATE TYPE "public"."actor_type" AS ENUM('agent', 'humain', 'systeme');--> statement-breakpoint
CREATE TYPE "public"."agent_run_status" AS ENUM('ok', 'erreur', 'sortie_invalide', 'bloque');--> statement-breakpoint
CREATE TYPE "public"."approval_status" AS ENUM('en_attente', 'valide', 'modifie', 'refuse', 'annule');--> statement-breakpoint
CREATE TYPE "public"."approval_type" AS ENUM('devis', 'pub', 'budget', 'email_prospection', 'reponse_avis', 'message');--> statement-breakpoint
CREATE TYPE "public"."contact_type" AS ENUM('particulier', 'pro');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('planifie', 'en_cours', 'termine', 'annule');--> statement-breakpoint
CREATE TYPE "public"."lead_source" AS ENUM('meta_lead_ads', 'site', 'veille_bodacc', 'veille_boamp', 'copro', 'partenaire', 'autre');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('nouveau', 'a_completer', 'qualifie', 'devis_a_valider', 'devis_valide', 'contacte', 'visite_prevue', 'signe', 'perdu', 'rejete');--> statement-breakpoint
CREATE TYPE "public"."loss_reason" AS ENUM('prix', 'delai', 'injoignable', 'concurrent', 'sans_reponse', 'autre');--> statement-breakpoint
CREATE TYPE "public"."message_channel" AS ENUM('email', 'sms', 'telegram', 'whatsapp', 'messenger');--> statement-breakpoint
CREATE TYPE "public"."message_direction" AS ENUM('entrant', 'sortant');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('simule', 'en_attente_validation', 'en_file', 'envoye', 'echec', 'bloque', 'recu');--> statement-breakpoint
CREATE TYPE "public"."opt_out_kind" AS ENUM('email', 'phone');--> statement-breakpoint
CREATE TYPE "public"."price_unit" AS ENUM('m2', 'heure', 'forfait', 'piece');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('brouillon', 'a_valider', 'valide', 'refuse', 'envoye', 'accepte', 'perdu');--> statement-breakpoint
CREATE TYPE "public"."rejection_reason" AS ENUM('hors_zone', 'hors_service', 'candidature', 'demarchage', 'spam', 'doublon');--> statement-breakpoint
CREATE TYPE "public"."segment" AS ENUM('particulier', 'fin_de_chantier', 'copropriete', 'bureaux_commerces');--> statement-breakpoint
CREATE TYPE "public"."soiling_level" AS ENUM('leger', 'standard', 'tres_sale');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('proprietaire', 'employe');--> statement-breakpoint
CREATE TABLE "ad_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"campaign_id" text,
	"campaign_name" text,
	"adset_id" text,
	"adset_name" text,
	"ad_id" text NOT NULL,
	"ad_name" text,
	"spend_cents" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"leads" integer DEFAULT 0 NOT NULL,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ad_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent" text NOT NULL,
	"step" text NOT NULL,
	"lead_id" uuid,
	"input" jsonb,
	"output" jsonb,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_micro_eur" bigint DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"status" "agent_run_status" NOT NULL,
	"error" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "approval_type" NOT NULL,
	"object_type" text NOT NULL,
	"object_id" text NOT NULL,
	"lead_id" uuid,
	"summary" text NOT NULL,
	"preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"proposed_by" text NOT NULL,
	"status" "approval_status" DEFAULT 'en_attente' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "capi_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"meta_lead_id" text NOT NULL,
	"stage" text NOT NULL,
	"sent_at" timestamp with time zone,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "capi_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "contact_type" DEFAULT 'particulier' NOT NULL,
	"first_name" text,
	"last_name" text,
	"company_name" text,
	"siret" text,
	"email" text,
	"email_normalized" text,
	"phone" text,
	"phone_e164" text,
	"address_raw" text,
	"address_label" text,
	"postcode" text,
	"city" text,
	"citycode" text,
	"lat" double precision,
	"lng" double precision,
	"distance_km" numeric(7, 2),
	"consent_at" timestamp with time zone,
	"consent_text" text,
	"consent_channel" text,
	"opposition_at" timestamp with time zone,
	"last_contact_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid,
	"lead_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone,
	"team" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photos_before" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photos_after" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photo_reuse_consent" boolean DEFAULT false NOT NULL,
	"photo_reuse_consent_at" timestamp with time zone,
	"actual_minutes" integer,
	"status" "job_status" DEFAULT 'planifie' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "lead_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" uuid NOT NULL,
	"source" "lead_source" NOT NULL,
	"source_ref" text NOT NULL,
	"meta_form_id" text,
	"meta_page_id" text,
	"campaign_id" text,
	"adset_id" text,
	"ad_id" text,
	"segment" "segment",
	"service" text,
	"status" "lead_status" DEFAULT 'nouveau' NOT NULL,
	"score" integer,
	"rejection_reason" "rejection_reason",
	"loss_reason" "loss_reason",
	"status_reason_detail" text,
	"customer_message" text,
	"raw_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extracted" jsonb,
	"surface_m2" numeric(9, 2),
	"rooms" integer,
	"quantity" integer,
	"soiling_level" "soiling_level",
	"desired_date" date,
	"desired_date_text" text,
	"floor" integer,
	"has_elevator" boolean,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"missing_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"address_raw" text,
	"address_label" text,
	"postcode" text,
	"city" text,
	"citycode" text,
	"lat" double precision,
	"lng" double precision,
	"distance_km" numeric(7, 2),
	"duplicate_of_lead_id" uuid,
	"assigned_to" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_response_at" timestamp with time zone,
	"complement_requested_at" timestamp with time zone,
	"complement_reminder_at" timestamp with time zone,
	"complement_received_at" timestamp with time zone,
	"qualified_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid,
	"contact_id" uuid,
	"direction" "message_direction" NOT NULL,
	"channel" "message_channel" NOT NULL,
	"template_key" text,
	"recipient" text,
	"subject" text,
	"content" text NOT NULL,
	"status" "message_status" NOT NULL,
	"status_detail" text,
	"provider_id" text,
	"idempotency_key" text,
	"approval_id" uuid,
	"sent_by" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "opt_outs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "opt_out_kind" NOT NULL,
	"value_hash" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opt_outs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "price_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service" text NOT NULL,
	"unit" "price_unit" NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"minimum_cents" integer DEFAULT 0 NOT NULL,
	"surcharges" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"minutes_per_unit" numeric(8, 2),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"number" text,
	"inputs" jsonb NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_ht_cents" integer,
	"vat_rate_bp" integer,
	"vat_cents" integer,
	"total_ttc_cents" integer,
	"computed_ht_cents" integer,
	"final_ht_cents" integer,
	"estimated_minutes" integer,
	"agents_count" integer,
	"below_cost" boolean DEFAULT false NOT NULL,
	"needs_visit" boolean DEFAULT false NOT NULL,
	"description" text,
	"cover_message" text,
	"status" "quote_status" DEFAULT 'brouillon' NOT NULL,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"modification_reason" text,
	"loss_reason" "loss_reason",
	"pdf_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "service_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"depot_label" text,
	"depot_lat" double precision NOT NULL,
	"depot_lng" double precision NOT NULL,
	"radius_km" numeric(6, 2) NOT NULL,
	"included_citycodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"excluded_citycodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"travel_fees" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "service_areas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"channel" "message_channel" NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"description" text,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text,
	"role" "user_role" DEFAULT 'employe' NOT NULL,
	"phone" text,
	"telegram_chat_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capi_events" ADD CONSTRAINT "capi_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ad_snapshots_date_ad_uq" ON "ad_snapshots" USING btree ("date","ad_id");--> statement-breakpoint
CREATE INDEX "agent_runs_agent_created_idx" ON "agent_runs" USING btree ("agent","created_at");--> statement-breakpoint
CREATE INDEX "agent_runs_created_idx" ON "agent_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "approvals_status_idx" ON "approvals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_pending_object_uq" ON "approvals" USING btree ("object_type","object_id") WHERE status = 'en_attente';--> statement-breakpoint
CREATE UNIQUE INDEX "capi_events_lead_stage_uq" ON "capi_events" USING btree ("lead_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_email_normalized_uq" ON "contacts" USING btree ("email_normalized") WHERE email_normalized is not null;--> statement-breakpoint
CREATE INDEX "contacts_phone_e164_idx" ON "contacts" USING btree ("phone_e164");--> statement-breakpoint
CREATE INDEX "contacts_siret_idx" ON "contacts" USING btree ("siret");--> statement-breakpoint
CREATE INDEX "jobs_scheduled_idx" ON "jobs" USING btree ("scheduled_at");--> statement-breakpoint
CREATE INDEX "jobs_lead_idx" ON "jobs" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_events_lead_idx" ON "lead_events" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_source_ref_uq" ON "leads" USING btree ("source","source_ref");--> statement-breakpoint
CREATE INDEX "leads_contact_idx" ON "leads" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "leads_status_idx" ON "leads" USING btree ("status");--> statement-breakpoint
CREATE INDEX "leads_assigned_idx" ON "leads" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX "leads_received_idx" ON "leads" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "leads_citycode_idx" ON "leads" USING btree ("citycode");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_idempotency_uq" ON "messages" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "messages_lead_idx" ON "messages" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "opt_outs_kind_hash_uq" ON "opt_outs" USING btree ("kind","value_hash");--> statement-breakpoint
CREATE INDEX "price_rules_service_idx" ON "price_rules" USING btree ("service","active");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_lead_version_uq" ON "quotes" USING btree ("lead_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_number_uq" ON "quotes" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "templates_key_channel_uq" ON "templates" USING btree ("key","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");