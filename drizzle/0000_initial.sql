CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`actor` text NOT NULL,
	`timestamp` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`reason` text
);
--> statement-breakpoint
CREATE TABLE `backtests` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`assumption_version` integer NOT NULL,
	`mae` real NOT NULL,
	`rmse` real NOT NULL,
	`directional_accuracy` real NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `business_follow_ups` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`question` text NOT NULL,
	`owner` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `document_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`page_or_section` text,
	`text` text NOT NULL,
	`searchable_text` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`processing_status` text NOT NULL,
	`uploaded_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `interview_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`interview_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`interview_id`) REFERENCES `interviews`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `interviews` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `product_assumptions` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`assumption_type` text NOT NULL,
	`numeric_value` text,
	`text_value` text,
	`unit` text,
	`confidence` real NOT NULL,
	`status` text NOT NULL,
	`source_type` text NOT NULL,
	`source_reference` text NOT NULL,
	`source_excerpt` text,
	`review_comment` text,
	`created_by` text NOT NULL,
	`approved_by` text,
	`effective_date` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assumption_version_idx` ON `product_assumptions` (`id`,`version`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`segment` text NOT NULL,
	`product_type` text NOT NULL,
	`asset_liability_type` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`business_owner` text NOT NULL,
	`current_balance_cents` integer NOT NULL,
	`base_client_rate_micros` integer NOT NULL,
	`reference_rate_id` text NOT NULL,
	`rate_type` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rate_sensitivities` (
	`product_id` text PRIMARY KEY NOT NULL,
	`pricing_mechanic` text NOT NULL,
	`sensitive_component` text NOT NULL,
	`lower_inflection_rate_micros` integer NOT NULL,
	`upper_inflection_rate_micros` integer NOT NULL,
	`beta_low_micros` integer NOT NULL,
	`beta_mid_micros` integer NOT NULL,
	`beta_high_micros` integer NOT NULL,
	`rate_floor_micros` integer NOT NULL,
	`rate_cap_micros` integer NOT NULL,
	`lag_months` integer NOT NULL,
	`price_setter` text NOT NULL,
	`commercial_margin_micros` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `risk_factors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`category` text NOT NULL,
	`base_value_micros` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scenario_factor_paths` (
	`id` text PRIMARY KEY NOT NULL,
	`scenario_id` text NOT NULL,
	`risk_factor_id` text NOT NULL,
	`month` integer NOT NULL,
	`value_micros` integer NOT NULL,
	`unit` text NOT NULL,
	`source_sentence` text NOT NULL,
	`confidence` real NOT NULL,
	`user_confirmed` integer NOT NULL,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenarios`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`risk_factor_id`) REFERENCES `risk_factors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `scenario_results` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`product_id` text NOT NULL,
	`month` integer NOT NULL,
	`opening_balance_cents` integer NOT NULL,
	`average_balance_cents` integer NOT NULL,
	`balance_cents` integer NOT NULL,
	`client_rate_micros` integer NOT NULL,
	`reference_rate_micros` integer NOT NULL,
	`interest_amount_cents` integer NOT NULL,
	`nii_contribution_cents` integer NOT NULL,
	`volume_change_cents` integer NOT NULL,
	`price_effect_cents` integer NOT NULL,
	`volume_effect_cents` integer NOT NULL,
	`interaction_effect_cents` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `scenario_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `scenario_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`scenario_id` text NOT NULL,
	`assumption_snapshot_version` text NOT NULL,
	`assumption_snapshot_json` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`completed_at` text,
	`engine_version` text NOT NULL,
	`scenario_version` integer NOT NULL,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenarios`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`narrative` text NOT NULL,
	`horizon_months` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `volume_sensitivities` (
	`product_id` text PRIMARY KEY NOT NULL,
	`driver_factor_id` text NOT NULL,
	`elasticity` real NOT NULL,
	`direction` text NOT NULL,
	`lower_bound_multiplier` real NOT NULL,
	`upper_bound_multiplier` real NOT NULL,
	`adjustment_lag_months` integer NOT NULL,
	`migration_destination_product_id` text,
	`migration_share` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`driver_factor_id`) REFERENCES `risk_factors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`migration_destination_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
