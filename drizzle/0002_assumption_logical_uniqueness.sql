DROP INDEX IF EXISTS `assumption_version_idx`;
--> statement-breakpoint
CREATE UNIQUE INDEX `assumption_logical_version_idx` ON `product_assumptions` (`product_id`,`assumption_type`,`version`);
--> statement-breakpoint
CREATE UNIQUE INDEX `assumption_single_active_idx` ON `product_assumptions` (`product_id`,`assumption_type`) WHERE `status` <> 'superseded';
