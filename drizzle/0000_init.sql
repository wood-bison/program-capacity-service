CREATE TABLE "capacity_movements" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "capacity_movements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"program_id" text NOT NULL,
	"reservation_id" uuid,
	"type" text NOT NULL,
	"delta_reserved_minor" bigint DEFAULT 0 NOT NULL,
	"delta_limit_minor" bigint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capacity_movements_type_valid" CHECK ("capacity_movements"."type" in ('RESERVE', 'RELEASE', 'LIMIT_CHANGE', 'RECONCILIATION_ADJUSTMENT', 'RECONCILIATION_RELEASE')),
	CONSTRAINT "capacity_movements_source_valid" CHECK ("capacity_movements"."source" in ('API', 'KAFKA', 'SEED'))
);
--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"base" char(3) NOT NULL,
	"quote" char(3) NOT NULL,
	"rate" numeric(20, 10) NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	CONSTRAINT "fx_rates_pk" PRIMARY KEY("base","quote"),
	CONSTRAINT "fx_rates_rate_at_least_one" CHECK ("fx_rates"."rate" >= 1),
	CONSTRAINT "fx_rates_distinct_currencies" CHECK ("fx_rates"."base" <> "fx_rates"."quote")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"topic" text NOT NULL,
	"key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"correlation_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "processed_messages" (
	"message_id" text PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "programs" (
	"id" text PRIMARY KEY NOT NULL,
	"currency" char(3) NOT NULL,
	"limit_minor" bigint NOT NULL,
	"reserved_minor" bigint DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"treasury_version" bigint DEFAULT 0 NOT NULL,
	"last_reconciled_as_of" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programs_limit_non_negative" CHECK ("programs"."limit_minor" >= 0),
	CONSTRAINT "programs_reserved_non_negative" CHECK ("programs"."reserved_minor" >= 0),
	CONSTRAINT "programs_status_valid" CHECK ("programs"."status" in ('ACTIVE', 'FROZEN', 'CLOSED')),
	CONSTRAINT "programs_currency_iso" CHECK ("programs"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"release_id" text NOT NULL,
	"invoice_amount_minor" bigint NOT NULL,
	"program_amount_minor" bigint NOT NULL,
	"requested_full" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "releases_reservation_release_unique" UNIQUE("reservation_id","release_id"),
	CONSTRAINT "releases_invoice_amount_positive" CHECK ("releases"."invoice_amount_minor" > 0),
	CONSTRAINT "releases_program_amount_non_negative" CHECK ("releases"."program_amount_minor" >= 0),
	CONSTRAINT "releases_source_valid" CHECK ("releases"."source" in ('API', 'KAFKA', 'SEED'))
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"program_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"status" text NOT NULL,
	"invoice_amount_minor" bigint NOT NULL,
	"invoice_currency" char(3) NOT NULL,
	"fx_base" char(3),
	"fx_quote" char(3),
	"fx_rate" numeric(20, 10),
	"fx_rate_as_of" timestamp with time zone,
	"program_amount_minor" bigint NOT NULL,
	"adjustment_minor" bigint DEFAULT 0 NOT NULL,
	"released_invoice_minor" bigint DEFAULT 0 NOT NULL,
	"released_program_minor" bigint DEFAULT 0 NOT NULL,
	"close_reason" text,
	"last_local_change_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservations_program_invoice_unique" UNIQUE("program_id","invoice_id"),
	CONSTRAINT "reservations_invoice_amount_positive" CHECK ("reservations"."invoice_amount_minor" > 0),
	CONSTRAINT "reservations_program_amount_positive" CHECK ("reservations"."program_amount_minor" > 0),
	CONSTRAINT "reservations_released_invoice_range" CHECK ("reservations"."released_invoice_minor" >= 0 and "reservations"."released_invoice_minor" <= "reservations"."invoice_amount_minor"),
	CONSTRAINT "reservations_released_program_non_negative" CHECK ("reservations"."released_program_minor" >= 0),
	CONSTRAINT "reservations_remaining_non_negative" CHECK ("reservations"."program_amount_minor" + "reservations"."adjustment_minor" - "reservations"."released_program_minor" >= 0),
	CONSTRAINT "reservations_status_valid" CHECK ("reservations"."status" in ('RESERVED', 'PARTIALLY_RELEASED', 'RELEASED')),
	CONSTRAINT "reservations_close_reason_valid" CHECK ("reservations"."close_reason" is null or "reservations"."close_reason" in ('REPAID', 'RECONCILED')),
	CONSTRAINT "reservations_fx_complete" CHECK (("reservations"."fx_rate" is null) = ("reservations"."fx_base" is null)
        and ("reservations"."fx_rate" is null) = ("reservations"."fx_quote" is null)
        and ("reservations"."fx_rate" is null) = ("reservations"."fx_rate_as_of" is null))
);
--> statement-breakpoint
ALTER TABLE "capacity_movements" ADD CONSTRAINT "capacity_movements_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_movements" ADD CONSTRAINT "capacity_movements_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "capacity_movements_program_created_idx" ON "capacity_movements" USING btree ("program_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fx_rates_pair_unique" ON "fx_rates" USING btree (least("base", "quote"),greatest("base", "quote"));--> statement-breakpoint
CREATE INDEX "outbox_unpublished_idx" ON "outbox" USING btree ("id") WHERE "outbox"."published_at" is null;--> statement-breakpoint
CREATE INDEX "outbox_published_at_idx" ON "outbox" USING btree ("published_at") WHERE "outbox"."published_at" is not null;--> statement-breakpoint
CREATE INDEX "processed_messages_processed_at_idx" ON "processed_messages" USING btree ("processed_at");--> statement-breakpoint
CREATE INDEX "reservations_program_status_idx" ON "reservations" USING btree ("program_id","status");