ALTER TABLE `scenario_runs` ADD `confirmed_factor_paths_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `scenario_runs` ADD `output_json` text DEFAULT '{}' NOT NULL;