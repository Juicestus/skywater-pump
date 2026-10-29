DROP INDEX "dispense_identity_idx";--> statement-breakpoint
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_pump_cycle_key" UNIQUE("pump_id","cycle_number");